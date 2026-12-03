// v1.6.42: the reader's fast poll (about every 60 s) of WIP and Estimate ROs created in the last 2 days, with their VINs.
// Auth: x-reader-key (same as /api/job-board). Saves the list, then re-checks waiting Bay Scan scans so a scan attaches
// to a new ticket as soon as its VIN shows up. Board D1 only; never touches Tekmetric.
import { r2Bucket } from "@/app/lib/r2";
import { runtimeEnv } from "@/app/lib/runtime";
import { rematchRecentScans } from "@/app/tech-board/bayscan-maintain";
import { sanitizeRecentRos, saveRecentRos } from "@/app/tech-board/bayscan-recent";
import { initializeTechBoard } from "@/app/tech-board/store";

export async function POST(request: Request) {
  const env = await runtimeEnv();
  if (!env.READER_API_KEY || request.headers.get("x-reader-key") !== env.READER_API_KEY) {
    return Response.json({ error: "Unauthorized reader" }, { status: 401 });
  }
  const body = await request.json().catch(() => null) as { ros?: unknown; capturedAt?: unknown } | null;
  if (!body || !Array.isArray(body.ros)) return Response.json({ error: "Invalid recent ROs payload" }, { status: 400 });
  const rows = sanitizeRecentRos(body.ros);
  const capturedAt = typeof body.capturedAt === "string" && Number.isFinite(Date.parse(body.capturedAt)) ? body.capturedAt : new Date().toISOString();
  await initializeTechBoard(env.DB as never);
  const saved = await saveRecentRos(env.DB as never, rows, capturedAt);
  let attached = 0;
  try { attached = await rematchRecentScans(env.DB as never, r2Bucket(env), new Date().toISOString()); }
  catch (error) { console.error("bayscan recent rematch failed", error); }
  return Response.json({ ok: true, count: saved, withVin: rows.filter((row) => row.vin).length, attached }, { status: 201 });
}
