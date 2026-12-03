// v1.6.42: Bay Scan matches a scan with no scanRequestId by itself, against WIP/Estimate ROs created in the last 2 days.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../app/lib/version.ts";
import { parseScan } from "../app/tech-board/bayscan.ts";
import { BAYSCAN_SQL, loadUnmatchedScans, saveScan } from "../app/tech-board/bayscan-store.ts";
import { rematchUnmatchedScans } from "../app/tech-board/bayscan-rematch.ts";
import {
  SCAN_HOLD_MS, isScanCandidate, loadRecentRos, matchRecentScan, sanitizeRecentRos, saveRecentRos, scanCandidates, scanIsHolding,
} from "../app/tech-board/bayscan-recent.ts";
import { IDENTIFIX_REQUESTS_SQL } from "../app/tech-board/identifix-store.ts";

const src = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const VIN = "1FMJU1JT0KEL12345";
function d1() {
  const sqlite = new DatabaseSync(":memory:");
  const stmt = (sql, values = []) => ({ bind: (...v) => stmt(sql, v), run: async () => sqlite.prepare(sql).run(...values),
    first: async () => sqlite.prepare(sql).get(...values) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values) }) });
  return { prepare: (sql) => stmt(sql), sqlite };
}
async function db() {
  const database = d1();
  for (const sql of [...BAYSCAN_SQL, IDENTIFIX_REQUESTS_SQL, `CREATE TABLE IF NOT EXISTS board_checkin (ro TEXT PRIMARY KEY, codes_json TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '')`]) await database.prepare(sql).run();
  return database;
}
const synced = (ro, extra = {}) => ({ ro: String(ro), customer: "Pat", vehicle: "2019 Ford Expedition", section: "work-in-progress", ageDays: 0, vin: "", ...extra });
const readerRow = (ro, extra = {}) => ({ roNumber: String(ro), section: "estimates", customer: "Guy Thomas", vehicle: "2019 Ford Expedition Limited", label: "", vin: "", detailUrl: `https://shop.example/repair-orders/${ro}`, ageDays: 0, createdMinutes: 14, ...extra });
const scan = (vin = VIN) => parseScan({ deviceId: "bay1", vin, scannedAt: "2026-12-03T17:00:00Z", odometer: 50000, modules: [{ name: "ECM", addr: "7E0", codes: [{ code: "P0301", status: "confirmed" }] }] }, "bay1");

test("build is v1.6.42 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[2-9]|[5-9]\d)$/);
});

test("only WIP and Estimate ROs created in the last 2 days are candidates", () => {
  assert.equal(isScanCandidate(synced(1, { section: "estimates", ageDays: 0 })), true);
  assert.equal(isScanCandidate(synced(2, { ageDays: 2 })), true, "a card that says 2d still counts");
  assert.equal(isScanCandidate(synced(3, { ageDays: 3 })), false);
  assert.equal(isScanCandidate(synced(4, { section: "completed" })), false);
  assert.equal(isScanCandidate(synced(5, { posted: true })), false);
  assert.equal(isScanCandidate(synced(6, { ageDays: undefined })), false, "no created age → not a candidate");
  assert.equal(isScanCandidate(synced(7, { status: "Posted" })), false);
});

test("full VIN first, then a unique last 6, and only among recent ROs", () => {
  const ros = [synced(1, { vin: VIN }), synced(2, { vin: "1FMJU1JT0KEL99999" }), synced(3, { vin: VIN, ageDays: 9 })];
  const full = matchRecentScan(VIN, ros, [], new Map());
  assert.deepEqual(full.matches.map((item) => item.ro), ["1"]);
  assert.equal(full.by, "vin");
  const misread = matchRecentScan("1FMJU1JT1KEL12345", ros, [], new Map());
  assert.equal(misread.by, "last6");
  assert.deepEqual(misread.matches.map((item) => item.ro), ["1"]);
  const twin = [synced(1, { vin: VIN }), synced(2, { vin: "2FMJU1JT0KEL12345" })];
  assert.equal(matchRecentScan("3FMJU1JT0KEL12345", twin, [], new Map()).matches.length, 0, "two last-6 fits is not a match");
  assert.equal(matchRecentScan(VIN, [synced(3, { vin: VIN, ageDays: 9 })], [], new Map()).matches.length, 0, "an old RO never matches");
});

test("the fast poll's VIN fills in an RO the full sync has no VIN for", () => {
  const merged = scanCandidates([synced(38836, { section: "estimates", ageDays: 0 })], [synced(38836, { section: "estimates", vin: VIN })]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].vin, VIN);
  const kept = scanCandidates([synced(5, { vin: VIN })], [synced(5, { vin: "" })]);
  assert.equal(kept[0].vin, VIN, "a VIN is never dropped by a later poll without one");
});

test("reader payload is sanitized: estimates/WIP only, VIN checked", () => {
  const rows = sanitizeRecentRos([readerRow(1, { vin: VIN.toLowerCase() }), readerRow(2, { section: "completed" }), readerRow(3, { vin: "bad" }), { nope: 1 }, null]);
  assert.deepEqual(rows.map((row) => [row.roNumber, row.vin]), [["1", VIN], ["3", ""]]);
  assert.deepEqual(sanitizeRecentRos("x"), []);
});

test("saved recent ROs keep a VIN and the earliest created time, and stale rows are cleared", async () => {
  const database = await db();
  const t0 = Date.parse("2026-12-03T17:00:00Z");
  await saveRecentRos(database, sanitizeRecentRos([readerRow(10, { createdMinutes: 5 })]), new Date(t0).toISOString());
  await saveRecentRos(database, sanitizeRecentRos([readerRow(10, { createdMinutes: 6, vin: VIN })]), new Date(t0 + 60000).toISOString());
  await saveRecentRos(database, sanitizeRecentRos([readerRow(10, { createdMinutes: 7 })]), new Date(t0 + 120000).toISOString());
  const rows = await loadRecentRos(database, t0 + 120000);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].vin, VIN);
  const stored = database.sqlite.prepare("SELECT created_at FROM board_recent_ros WHERE ro = '10'").get();
  assert.equal(stored.created_at, new Date(t0 - 5 * 60000).toISOString());
  assert.equal((await loadRecentRos(database, t0 + 7 * 3600 * 1000)).length, 0, "rows the reader stopped sending expire");
});

test("a scan with a VIN no ticket has yet is held for 5 minutes, then shows as Unmatched", () => {
  const now = Date.parse("2026-12-03T17:10:00Z");
  const fresh = { vin: VIN, receivedAt: new Date(now - 60000).toISOString(), status: "unmatched" };
  assert.equal(scanIsHolding(fresh, now), true);
  assert.equal(scanIsHolding({ ...fresh, receivedAt: new Date(now - SCAN_HOLD_MS - 1000).toISOString() }, now), false);
  assert.equal(scanIsHolding({ ...fresh, vin: "" }, now), false, "no VIN can never match, so it is not held");
  assert.equal(scanIsHolding({ ...fresh, status: "attached" }, now), false);
});

test("end to end: scan first, ticket appears, the fast poll attaches the held scan", async () => {
  const database = await db();
  const t0 = Date.parse("2026-12-03T17:00:00Z");
  const scanned = scan();
  assert.equal(matchRecentScan(scanned.vin, [], await loadRecentRos(database, t0), new Map()).matches.length, 0);
  const id = await saveScan(database, scanned, "", 0, new Date(t0).toISOString());
  assert.equal((await loadUnmatchedScans(database)).length, 1);
  // 1 minute later the reader's poll sees the new estimate WITH its VIN.
  const poll = new Date(t0 + 60000);
  await saveRecentRos(database, sanitizeRecentRos([readerRow(38836, { vin: VIN, createdMinutes: 1 })]), poll.toISOString());
  const candidates = scanCandidates([], await loadRecentRos(database, poll.getTime()));
  const attached = await rematchUnmatchedScans(database, candidates, new Map(), poll.toISOString());
  assert.equal(attached, 1);
  const row = database.sqlite.prepare("SELECT ro, status, attached_by FROM board_bayscan_scans WHERE id = ?").get(id);
  assert.equal(row.ro, "38836");
  assert.equal(row.status, "attached");
  assert.match(row.attached_by, /Bay Scan/);
  assert.equal((await loadUnmatchedScans(database)).length, 0);
});

test("a held scan does not attach to an older RO that has the VIN", async () => {
  const database = await db();
  const t0 = Date.parse("2026-12-03T17:00:00Z");
  await saveScan(database, scan(), "", 0, new Date(t0).toISOString());
  const attached = await rematchUnmatchedScans(database, scanCandidates([synced(900, { vin: VIN, ageDays: 20 })], []), new Map(), new Date(t0 + 60000).toISOString());
  assert.equal(attached, 0);
  assert.equal((await loadUnmatchedScans(database)).length, 1);
});

test("wiring: scan route uses the recent pool, keeps scanRequestId, and the reader endpoint is key-guarded", () => {
  const route = src("../app/api/bayscan/scan/route.ts");
  assert.match(route, /matchRecentScan\(scan\.vin, await loadSyncedRos\(db\), await loadRecentRos\(db\)/);
  assert.match(route, /receiveRequestedScan\(db as never, scan, requestId/);
  assert.match(route, /holding: true/);
  const recent = src("../app/api/job-board/recent/route.ts");
  assert.match(recent, /x-reader-key/);
  assert.match(recent, /READER_API_KEY/);
  assert.match(recent, /rematchRecentScans/);
  assert.doesNotMatch(recent, /tekmetric\.com/i);
  assert.match(src("../app/tech-board/bayscan-maintain.ts"), /scanCandidates\(ros, await loadRecentRos/);
  assert.match(src("../app/tech-board/actions.ts"), /holding: scanIsHolding/);
});
