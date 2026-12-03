// v1.6.42: Bay Scan matches a scan with no scanRequestId by itself. Candidates are only WIP and Estimate ROs created in the
// last 2 days: full VIN first, then a unique last 6. A scan nobody matches is held for 5 minutes (re-checked every time the
// reader's fast poll brings new ROs) before it shows as Unmatched. Board D1 only. Never touches Tekmetric.
import { matchScanVin, normalizeVin, validVin, type OpenRo } from "./bayscan.ts";

type Bound = { run(): Promise<unknown>; first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results: T[] }> };
type Stmt = Bound & { bind(...values: unknown[]): Bound };
type Db = { prepare(sql: string): Stmt; batch?(statements: unknown[]): Promise<unknown> };

/** Job Board cards show whole days, so "2d ago" (48–72 h) still counts. */
export const RECENT_RO_DAYS = 2;
export const SCAN_HOLD_MS = 5 * 60 * 1000;
/** Reader rows older than this are ignored (the reader polls about every minute). */
export const RECENT_ROW_FRESH_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CANDIDATE_SECTIONS = new Set(["estimates", "work-in-progress"]);

export type RecentRoInput = { roNumber: string; section: string; customer: string; vehicle: string; label: string; vin: string; detailUrl: string; ageDays: number; createdMinutes: number };

/** Reader payload → clean rows. Estimates and WIP only; at most 300. */
export function sanitizeRecentRos(value: unknown): RecentRoInput[] {
  if (!Array.isArray(value)) return [];
  const out: RecentRoInput[] = [];
  for (const raw of value.slice(0, 300)) {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const roNumber = String(item.roNumber ?? "").replace(/\D/g, "").slice(0, 20);
    const section = String(item.section ?? "");
    if (!roNumber || !CANDIDATE_SECTIONS.has(section)) continue;
    const vin = normalizeVin(item.vin);
    out.push({
      roNumber, section, customer: String(item.customer ?? "").slice(0, 120), vehicle: String(item.vehicle ?? "").slice(0, 160),
      label: String(item.label ?? "").slice(0, 80), vin: validVin(vin) ? vin : "", detailUrl: String(item.detailUrl ?? "").slice(0, 1000),
      ageDays: Math.max(0, Math.min(3650, Math.floor(Number(item.ageDays) || 0))),
      createdMinutes: Math.max(0, Math.min(60 * 24 * 3650, Math.floor(Number(item.createdMinutes) || 0))),
    });
  }
  return out;
}

/** Upsert the reader's recent ROs. A VIN once seen is kept, and the earliest created time wins. */
export async function saveRecentRos(db: Db, rows: RecentRoInput[], capturedAt: string) {
  const captured = Date.parse(capturedAt);
  const base = Number.isFinite(captured) ? captured : Date.now();
  const seen = new Date(base).toISOString();
  for (const row of rows) {
    const created = new Date(base - row.createdMinutes * 60000).toISOString();
    await db.prepare(`INSERT INTO board_recent_ros (ro, section, customer, vehicle, label, vin, detail_url, age_days, created_at, seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ro) DO UPDATE SET section = excluded.section, customer = excluded.customer, vehicle = excluded.vehicle, label = excluded.label,
        vin = CASE WHEN excluded.vin <> '' THEN excluded.vin ELSE board_recent_ros.vin END,
        detail_url = CASE WHEN excluded.detail_url <> '' THEN excluded.detail_url ELSE board_recent_ros.detail_url END,
        age_days = excluded.age_days, created_at = MIN(board_recent_ros.created_at, excluded.created_at), seen_at = excluded.seen_at`)
      .bind(row.roNumber, row.section, row.customer, row.vehicle, row.label, row.vin, row.detailUrl, row.ageDays, created, seen).run();
  }
  // The reader sends the whole current list, so anything it stopped sending is gone (6 h of grace for a missed poll).
  await db.prepare(`DELETE FROM board_recent_ros WHERE seen_at < ?`).bind(new Date(base - RECENT_ROW_FRESH_MS).toISOString()).run();
  return rows.length;
}

export async function loadRecentRos(db: Db, nowMs = Date.now()): Promise<OpenRo[]> {
  const rows = await db.prepare(`SELECT * FROM board_recent_ros WHERE seen_at >= ? AND created_at >= ? ORDER BY created_at DESC LIMIT 500`)
    .bind(new Date(nowMs - RECENT_ROW_FRESH_MS).toISOString(), new Date(nowMs - (RECENT_RO_DAYS + 1) * DAY_MS).toISOString())
    .all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
  return rows.results.map((row) => ({
    ro: String(row.ro), customer: String(row.customer || ""), vehicle: String(row.vehicle || ""), vin: String(row.vin || ""),
    section: String(row.section || ""), detailUrl: String(row.detail_url || ""), ageDays: Number(row.age_days) || 0, status: "",
  }));
}

/** An open Estimate or WIP RO the Job Board shows as created within RECENT_RO_DAYS. No age means it is not a candidate. */
export function isScanCandidate(ro: OpenRo) {
  if (!CANDIDATE_SECTIONS.has(String(ro.section || ""))) return false;
  if (ro.posted || /closed|posted|paid/i.test(String(ro.status || ""))) return false;
  return typeof ro.ageDays === "number" && ro.ageDays <= RECENT_RO_DAYS;
}

/** Full-sync ROs plus the fast poll's ROs. For the same RO the fast poll's fields win, but a VIN is never dropped. */
export function scanCandidates(synced: OpenRo[], recent: OpenRo[]): OpenRo[] {
  const byRo = new Map<string, OpenRo>();
  for (const ro of synced) if (isScanCandidate(ro)) byRo.set(ro.ro, ro);
  for (const ro of recent) {
    if (!isScanCandidate(ro)) continue;
    const prior = byRo.get(ro.ro);
    byRo.set(ro.ro, { ...(prior ?? {}), ...ro, vin: ro.vin || prior?.vin || "" });
  }
  return [...byRo.values()];
}

/** VIN match for a scan with no request: full VIN, then unique last 6, among scan candidates only. */
export function matchRecentScan(vin: string, synced: OpenRo[], recent: OpenRo[], writerVins: Map<string, string>) {
  return matchScanVin(vin, scanCandidates(synced, recent), writerVins);
}

/** A scan with a readable VIN that nobody matched yet is held (not shown as Unmatched) for SCAN_HOLD_MS. */
export function scanIsHolding(scan: { vin: string; receivedAt: string; status?: string }, nowMs = Date.now()) {
  if (scan.status && scan.status !== "unmatched") return false;
  if (!validVin(normalizeVin(scan.vin))) return false;
  const received = Date.parse(scan.receivedAt);
  return Number.isFinite(received) && nowMs - received < SCAN_HOLD_MS;
}
