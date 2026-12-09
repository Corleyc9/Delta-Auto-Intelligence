import { runtimeEnv } from "@/app/lib/runtime";
import { readNotGradedBefore, runVerifyCleanup, storeVerifyLabelReads, type LabelRead } from "@/app/lib/verify-cleanup";
import { cycleSeenAt, isBeforeVerifyCutoff, isRepairOrderDetailUrl, normalizeRoNumber } from "@/app/lib/verify-queue";
import { ensureSchema } from "@/db/ensure-schema";

const BATCH = 8;

function readerAuthorized(request: Request, env: Record<string, unknown>): boolean {
  const key = typeof env.READER_API_KEY === "string" ? env.READER_API_KEY : "";
  return Boolean(key) && request.headers.get("x-reader-key") === key;
}

/**
 * Repair orders the reader may open and read, and only when its off-board
 * check is turned on. Pending cycles that are not on the latest Job Board,
 * do not already have a direct page read, and were first seen on or after
 * the reset cutoff. Older cycles are not listed. The reader default is off.
 */
export async function GET(request: Request) {
  const env = await runtimeEnv();
  if (!readerAuthorized(request, env)) return Response.json({ error: "Unauthorized reader" }, { status: 401 });
  await ensureSchema(env.DB);
  const [pending, boardRow, notGradedBefore] = await Promise.all([
    env.DB.prepare(`SELECT ro_number, detail_url, current_label_source, diagnosed_at, first_seen_at
      FROM ro_verification_cycles WHERE status = 'pending'
      ORDER BY diagnosed_at ASC, id ASC`).all<Record<string, unknown>>(),
    env.DB.prepare(`SELECT repair_orders_json FROM job_board_snapshots
      WHERE repair_orders_json <> '[]'
      ORDER BY captured_at DESC, id DESC LIMIT 1`).first<{ repair_orders_json?: string }>(),
    readNotGradedBefore(env.DB),
  ]);
  const onBoard = new Set<string>();
  try {
    const parsed = JSON.parse(String(boardRow?.repair_orders_json || "[]"));
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const ro = normalizeRoNumber((item as { roNumber?: string }).roNumber);
        if (ro) onBoard.add(ro);
      }
    }
  } catch {
    // An unreadable board snapshot confirms nobody. The reader will not guess.
  }
  const checks = [];
  for (const row of pending.results ?? []) {
    if (checks.length >= BATCH) break;
    const roNumber = normalizeRoNumber(row.ro_number);
    if (!roNumber || onBoard.has(roNumber)) continue;
    if (String(row.current_label_source || "") === "ro-page") continue;
    const seen = cycleSeenAt({
      diagnosedAt: String(row.diagnosed_at || ""),
      firstSeenAt: row.first_seen_at ? String(row.first_seen_at) : "",
    });
    if (isBeforeVerifyCutoff(seen, notGradedBefore)) continue;
    const detailUrl = String(row.detail_url || "");
    if (!isRepairOrderDetailUrl(detailUrl)) continue;
    checks.push({ roNumber, detailUrl });
  }
  return Response.json({ checks });
}

/** Reader posts the label and GP/hr it read. Then the same idempotent cleanup runs. */
export async function POST(request: Request) {
  const env = await runtimeEnv();
  if (!readerAuthorized(request, env)) return Response.json({ error: "Unauthorized reader" }, { status: 401 });
  const body = await request.json().catch(() => null) as { reads?: LabelRead[] } | null;
  if (!body || !Array.isArray(body.reads)) return Response.json({ error: "Invalid label reads" }, { status: 400 });
  await ensureSchema(env.DB);
  const nowIso = new Date().toISOString();
  const stored = await storeVerifyLabelReads(env.DB, body.reads.slice(0, 20), nowIso);
  const cleanup = await runVerifyCleanup(env.DB, new Date(nowIso));
  return Response.json({ ...cleanup, stored });
}
