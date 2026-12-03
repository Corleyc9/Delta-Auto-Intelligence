// v1.6.39: a Bay Scan with no readable VIN is saved unmatched instead of rejected.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../app/lib/version.ts";
import {
  botUnmatchedScans, matchScanVin, parseScan, unmatchedHeaderBadge, unmatchedVinLabel,
} from "../app/tech-board/bayscan.ts";
import { postPhotoRequest, savePhotoUpload } from "../app/tech-board/bayscan-photo.ts";
import { commitScanAttach, rematchUnmatchedScans } from "../app/tech-board/bayscan-rematch.ts";
import { BAYSCAN_SQL, ensureBayScanJobShape, getScan, loadRoVins, loadUnmatchedScans, saveScan } from "../app/tech-board/bayscan-store.ts";
import { IDENTIFIX_REQUESTS_SQL } from "../app/tech-board/identifix-store.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const VIN = "1GNSCBKC7FR182715";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const now = "2026-12-02T16:00:00.000Z";
const blank = (extra = {}) => ({
  deviceId: "bay1", scannedAt: now, modules: [{ name: "ECM", addr: "7E0", codes: [{ code: "P0420", status: "stored" }, { code: "P0430", status: "stored" }] }],
  ...extra,
});

function d1() {
  const sqlite = new DatabaseSync(":memory:");
  const stmt = (sql, values = []) => ({ bind: (...v) => stmt(sql, v), run: async () => sqlite.prepare(sql).run(...values),
    first: async () => sqlite.prepare(sql).get(...values) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values) }) });
  return { prepare: (sql) => stmt(sql), sqlite };
}
async function db() {
  const database = d1();
  for (const sql of [...BAYSCAN_SQL, IDENTIFIX_REQUESTS_SQL, `CREATE TABLE IF NOT EXISTS board_checkin (ro TEXT PRIMARY KEY, codes_json TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '')`]) await database.prepare(sql).run();
  await ensureBayScanJobShape(database);
  return database;
}

test("build is v1.6.39 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(39|[4-9]\d)$/);
});

test("a missing VIN is saved unmatched, and a malformed VIN is still rejected", async () => {
  for (const vin of [undefined, null, "", "   "]) {
    const scan = parseScan(blank({ vin }));
    assert.equal("error" in scan, false, String(vin));
    assert.equal(scan.vin, "");
  }
  assert.equal(parseScan(blank({ vin: "123" })).error, "vin must be a 17-character VIN");
  assert.equal(parseScan(blank({ vin: "1GNSCBKC7FR18271" })).error, "vin must be a 17-character VIN");
  assert.equal(parseScan(blank({ vin: "1GNSCBKC7FR18271I" })).error, "vin must be a 17-character VIN");

  const database = await db();
  const scan = parseScan(blank());
  const id = await saveScan(database, scan, "", 0, now);
  assert.ok(id > 0);
  const listed = await loadUnmatchedScans(database);
  assert.deepEqual(listed.map((item) => item.id), [id]);
  assert.equal(listed[0].status, "unmatched");
  assert.equal(listed[0].vin, "");
  assert.equal(unmatchedVinLabel(""), "VIN unreadable");
  assert.equal(unmatchedVinLabel(VIN), `VIN ${VIN}`);
  assert.deepEqual(matchScanVin("", [{ ro: "10", customer: "A", vehicle: "Tahoe", vin: VIN, section: "work-in-progress" }], new Map()), { matches: [], by: "none", unknownVin: 0 });
  assert.deepEqual(botUnmatchedScans(listed), [{ id, time: now, vin: null, codeCount: 2, photoCount: 0 }]);
});

test("rematch skips a VIN-less scan, and attaching it does not write an empty VIN", async () => {
  const database = await db();
  const scan = parseScan(blank());
  const id = await saveScan(database, scan, "", 0, now);
  const open = [{ ro: "10", customer: "Pat", vehicle: "2015 Chevrolet Tahoe", vin: VIN, section: "work-in-progress" }];
  assert.equal(await rematchUnmatchedScans(database, open, new Map(), now), 0);
  assert.equal((await getScan(database, id)).status, "unmatched");
  assert.equal(await commitScanAttach(database, id, open[0], "Devin", now), true);
  assert.equal((await getScan(database, id)).status, "attached");
  assert.equal((await getScan(database, id)).ro, "10");
  assert.equal((await loadRoVins(database)).has("10"), false);

  const withVin = parseScan(blank({ vin: VIN }));
  const other = await saveScan(database, withVin, "", 0, "2026-12-02T16:05:00.000Z");
  assert.equal(await commitScanAttach(database, other, { ro: "11", customer: "Kim", vehicle: "Tahoe" }, "Devin", "2026-12-02T16:06:00.000Z"), true);
  assert.equal((await loadRoVins(database)).get("11"), VIN);
});

test("a photo upload for a VIN-less scanId is stored on that scan", async () => {
  const database = await db();
  const id = await saveScan(database, parseScan(blank()), "", 0, now);
  const photo = await postPhotoRequest(database, { clientId: "blank-vin", scanId: id, requestedAt: now, vin: "", ageSec: 0 }, "bay1", new Date(now));
  const body = await photo.json();
  assert.equal(photo.status, 200);
  assert.equal(body.scanId, id);
  const uploaded = await savePhotoUpload(database, { async put() {} }, { requestId: body.requestId, seq: 1, bytes: JPEG, contentType: "image/jpeg", now: new Date(now) });
  const saved = await uploaded.json();
  assert.equal(uploaded.status, 200);
  assert.equal(saved.ok, true);
  assert.equal(saved.scanId, id);
  const listed = await loadUnmatchedScans(database);
  assert.equal(listed[0].photos.length, 1);
  assert.equal(botUnmatchedScans(listed)[0].photoCount, 1);
  assert.equal(botUnmatchedScans(listed)[0].vin, null);
});

test("the header badge counts unmatched scans and the list labels a missing VIN", () => {
  assert.equal(unmatchedHeaderBadge(0), null);
  assert.deepEqual(unmatchedHeaderBadge(2), { count: 2, href: "#unmatched-scans", label: "2 unmatched" });
  const panel = src("../app/tech-board/TechBoardPanel.tsx");
  const tech = src("../app/tech-board/TechPage.tsx");
  assert.match(panel, /unmatchedHeaderBadge\(\(board\.unmatchedScans \?\? \[\]\)\.filter\(\(scan\) => !scan\.holding\)\.length\)/);
  assert.match(panel, /data-testid="unmatched-badge"/);
  assert.match(panel, /href=\{unmatchedBadge\.href\}/);
  assert.match(panel, /techView \? null : unmatchedHeaderBadge/);
  assert.match(panel, /unmatchedVinLabel\(item\.vin\)/);
  assert.match(panel, /roListRank\(item\) < 2/);
  assert.match(panel, /<ScanPhotos photos=\{item\.photos\}/);
  assert.match(panel, /<RoPicker ros=\{openRos\}/);
  assert.equal(tech.includes("unmatched-badge"), false);
  assert.match(src("../app/api/tech-board/bot/route.ts"), /unmatchedScans: botUnmatchedScans\(board\.unmatchedScans \?\? \[\]\)/);
  assert.match(src("../app/tech-board/bayscan-rematch.ts"), /if \(!validVin\(scan\.vin\)\) continue/);
  assert.match(src("../app/tech-board/bayscan-rematch.ts"), /validVin\(scan\.vin\) && !\(await loadRoVins/);
});
