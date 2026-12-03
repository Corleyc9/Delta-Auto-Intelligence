// v1.6.34: a 0-code Bay Scan still queues the report and photos; status and photo upload errors are JSON, not a blank 500.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../app/lib/version.ts";
import { handleApi } from "../app/lib/api-errors.ts";
import { boardScanStatusText, parseScan, scanCodes } from "../app/tech-board/bayscan.ts";
import { attachScan } from "../app/tech-board/bayscan-attach.ts";
import { enqueueMatchedPhotoJobs, publishBayScanAttachment } from "../app/tech-board/bayscan-jobs.ts";
import { postPhotoRequest, savePhotoUpload } from "../app/tech-board/bayscan-photo.ts";
import { buildReport, renderReportFile, reportLines } from "../app/tech-board/bayscan-report.ts";
import { postScanRequestStatus } from "../app/tech-board/bayscan-request.ts";
import { createScanRequest, claimScanRequest, receiveRequestedScan } from "../app/tech-board/bayscan-request.ts";
import {
  BAYSCAN_SQL, ensureBayScanJobShape, getBayScanJobByPhoto, getBayScanJobByScan, insertPhotoRow,
} from "../app/tech-board/bayscan-store.ts";
import { IDENTIFIX_REQUESTS_SQL } from "../app/tech-board/identifix-store.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const VIN = "1G4ZP5SS2HU134197";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const plus = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();
const zeroScan = () => parseScan({
  deviceId: "mac1", vin: VIN, scannedAt: "2026-12-01T15:00:00.000Z",
  modules: [{ name: "ECM", addr: "7E0", codes: [] }, { name: "TCM", addr: "7E1", codes: [] }],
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
function bucket() {
  const memory = new Map();
  return { memory, async put(key, bytes, options) { memory.set(key, { bytes, type: options?.httpMetadata?.contentType }); } };
}

test("build is v1.6.34 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[4-9]|[4-9]\d)$/);
});

test("a 0-code report names the VIN, every module, and No codes, and still queues for Tekmetric", async () => {
  const scan = zeroScan();
  assert.equal(scanCodes(scan).length, 0);
  const report = buildReport(scan, { scanId: 9, ro: "38757", customer: "Pat", vehicle: "2017 Buick" });
  const lines = reportLines(report).join("\n");
  assert.match(lines, new RegExp(VIN));
  assert.match(lines, /ECM/);
  assert.match(lines, /TCM/);
  assert.match(lines, /No codes/);
  const file = renderReportFile(report);
  const pdf = new TextDecoder().decode(file.bytes);
  assert.ok(pdf.includes(VIN));
  assert.ok(pdf.includes("ECM"));
  assert.ok(pdf.includes("TCM"));
  assert.ok(pdf.includes("No codes"));

  const database = await db();
  const now = "2026-12-01T15:00:00.000Z";
  const ro = { ro: "38757", customer: "Pat", vehicle: "2017 Buick", vin: VIN, detailUrl: "https://shop.tekmetric.com/admin/shop/1/repair-orders/38757" };
  const identifix = await attachScan(database, scan, ro, "Bay Scan mac1", now);
  assert.equal(identifix, 0, "no codes, so no Identifix request");
  const checkin = await database.prepare(`SELECT codes_json, notes FROM board_checkin WHERE ro = ?`).bind("38757").first();
  assert.equal(checkin.codes_json, "[]");
  assert.match(checkin.notes, new RegExp(VIN));
  assert.match(checkin.notes, /No codes/);
  assert.equal((await database.prepare(`SELECT COUNT(*) AS n FROM board_identifix_requests`).first()).n, 0);

  const published = await publishBayScanAttachment(database, { scanId: 9, scan, ro, now }, bucket());
  assert.equal(published.job.roNumber, "38757");
  assert.equal(published.job.kind, "report");
  assert.match(published.job.filename, /BayScan-RO38757/);
  const photo = await insertPhotoRow(database, { scanId: 9, requestId: 4, seq: 1, capturedAt: now, now });
  await database.prepare(`UPDATE bayscan_photos SET file_key = ?, filename = ? WHERE id = ?`).bind(`bayscan/9/photos/${photo.id}.jpg`, "checkin.jpg", photo.id).run();
  assert.equal(await enqueueMatchedPhotoJobs(database, 9, ro, now), 1);
  const photoJob = await getBayScanJobByPhoto(database, photo.id);
  assert.equal(photoJob.kind, "photo");
  assert.equal(photoJob.roNumber, "38757");
});

test("a matched 0-code scan queues the report and a later photo, and the button does not say the RO is saved", async () => {
  const database = await db();
  const now = "2026-12-01T15:00:00.000Z";
  const memory = bucket();
  const created = await createScanRequest(database, { ro: "", requestedBy: "Tech Board" }, now);
  await claimScanRequest(database, plus(now, 1000));
  const response = await receiveRequestedScan(database, zeroScan(), created.request.id, {
    ros: [{ ro: "38757", customer: "Pat", vehicle: "2017 Buick", vin: VIN, section: "work-in-progress", detailUrl: "https://shop.tekmetric.com/admin/shop/1/repair-orders/38757" }],
    writerVins: new Map(), now: plus(now, 2000), bucket: memory,
  });
  const body = await response.json();
  assert.equal(body.matched, true);
  assert.equal(body.ro, "38757");
  assert.equal(scanCodes(zeroScan()).length, 0);
  const report = await getBayScanJobByScan(database, body.scanId);
  assert.equal(report.roNumber, "38757");
  assert.ok(memory.memory.size >= 1, "the no-codes PDF was stored");
  assert.equal((await database.prepare(`SELECT COUNT(*) AS n FROM board_identifix_requests`).first()).n, 0);
  const notes = await database.prepare(`SELECT notes FROM board_checkin WHERE ro = ?`).bind("38757").first();
  assert.match(notes.notes, /No codes/);

  const photo = await postPhotoRequest(database, { clientId: "zero", scanId: body.scanId, requestedAt: plus(now, 2000), vin: VIN, ageSec: 0 }, "mac1", new Date(plus(now, 2500)));
  assert.equal(photo.status, 200);
  const photoBody = await photo.json();
  assert.equal(photoBody.scanId, body.scanId);
  const uploaded = await savePhotoUpload(database, memory, { requestId: photoBody.requestId, seq: 1, bytes: JPEG, contentType: "image/jpeg", now: new Date(plus(now, 3000)) });
  const uploadedBody = await uploaded.json();
  assert.equal(uploaded.status, 200);
  assert.equal(uploadedBody.attachQueued, true);
  const again = await savePhotoUpload(database, memory, { requestId: photoBody.requestId, seq: 1, bytes: JPEG, contentType: "image/jpeg", now: new Date(plus(now, 4000)) });
  assert.equal(again.status, 200);
  assert.equal((await database.prepare(`SELECT COUNT(*) AS n FROM bayscan_photos WHERE request_id = ? AND seq = 1`).bind(photoBody.requestId).first()).n, 1);
  assert.equal((await database.prepare(`SELECT COUNT(*) AS n FROM board_bayscan_jobs WHERE photo_id = ?`).bind(uploadedBody.photoId).first()).n, 1);
  const raced = await insertPhotoRow(database, { scanId: body.scanId, requestId: photoBody.requestId, seq: 1, capturedAt: plus(now, 4000), now: plus(now, 4000) });
  assert.equal(raced.id, uploadedBody.photoId);

  const view = (await (await import("../app/tech-board/bayscan-request.ts")).loadScanRequestViews(database, plus(now, 5000))).find((item) => item.id === created.request.id);
  assert.equal(view.tekStatus, "queued");
  assert.equal(boardScanStatusText(view), "Matched to RO 38757, queued for Tekmetric");
  assert.equal(boardScanStatusText({ ...view, tekStatus: "attached" }), "Matched to RO 38757, attached to Tekmetric");
  assert.match(boardScanStatusText({ ...view, tekStatus: "failed", tekError: "no media tile" }), /Failed: no media tile/);
  assert.equal(boardScanStatusText({ status: "done", matchedRo: "" }), "Done — no matching RO, sent to Unmatched");
});

test("scanning status accepts the live-status body and requestId, and a D1 throw is JSON", async () => {
  const database = await db();
  const now = "2026-12-01T14:58:00.000Z";
  const created = await createScanRequest(database, { ro: "", requestedBy: "Tech Board" }, now);
  await claimScanRequest(database, plus(now, 1000));
  const posted = await postScanRequestStatus(database, {
    id: created.request.id, requestId: created.request.id, status: "scanning", state: "running",
    step: "looking_for_dongle", message: "Looking for dongle…", ts: "2026-12-01T14:58:17.000Z",
  }, plus(now, 2000));
  assert.equal(posted.status, 200);
  assert.deepEqual(await posted.json(), { ok: true });
  const row = await database.prepare(`SELECT status, message FROM bayscan_scan_requests WHERE id = ?`).bind(created.request.id).first();
  assert.equal(row.status, "scanning");
  assert.equal(row.message, "Looking for dongle…");
  const alias = await postScanRequestStatus(database, { requestId: created.request.id, status: "scanning", message: "Reading VIN…" }, plus(now, 3000));
  assert.equal(alias.status, 200);
  assert.equal((await database.prepare(`SELECT message FROM bayscan_scan_requests WHERE id = ?`).bind(created.request.id).first()).message, "Reading VIN…");
  const mismatch = await postScanRequestStatus(database, { id: created.request.id, requestId: created.request.id + 1, status: "scanning" }, plus(now, 4000));
  assert.equal(mismatch.status, 400);

  const statusRoute = src("../app/api/bayscan/scan-request/status/route.ts");
  const uploadRoute = src("../app/api/bayscan/photo/upload/route.ts");
  assert.match(statusRoute, /handleApi\("bayscan-scan-request-status"/);
  assert.match(uploadRoute, /handleApi\("bayscan-photo-upload"/);
  assert.equal(statusRoute.includes("progress_step"), false);
  assert.equal(src("../app/tech-board/bayscan-request.ts").includes("progress_log"), false);

  const blown = await handleApi("bayscan-scan-request-status", async () => { throw new Error("D1_ERROR: no such column progress_step"); });
  assert.equal(blown.status, 500);
  const blownBody = await blown.json();
  assert.equal(blownBody.error, "bayscan-scan-request-status failed");
  assert.match(blownBody.detail, /progress_step/);
  const uploadBlown = await handleApi("bayscan-photo-upload", async () => { throw new Error("D1_ERROR: UNIQUE constraint failed"); });
  assert.equal(uploadBlown.status, 500);
  assert.match((await uploadBlown.json()).detail, /UNIQUE/);
});

test("a photo insert that is not a duplicate returns the D1 detail", async () => {
  const database = await db();
  const now = "2026-12-01T15:00:00.000Z";
  const memory = bucket();
  const created = await createScanRequest(database, { ro: "" }, now);
  const response = await receiveRequestedScan(database, zeroScan(), created.request.id, {
    ros: [{ ro: "38757", customer: "Pat", vehicle: "Car", vin: VIN, section: "work-in-progress" }],
    writerVins: new Map(), now: plus(now, 1000), bucket: memory,
  });
  const scanId = (await response.json()).scanId;
  const photo = await postPhotoRequest(database, { clientId: "fail", scanId, requestedAt: plus(now, 1000), vin: VIN, ageSec: 0 }, "mac1", new Date(plus(now, 1500)));
  const requestId = (await photo.json()).requestId;
  const real = database.prepare.bind(database);
  database.prepare = (sql) => {
    if (String(sql).startsWith("INSERT INTO bayscan_photos")) {
      return { bind: () => ({ run: async () => { throw new Error("D1_ERROR: disk I/O"); } }) };
    }
    return real(sql);
  };
  const failed = await savePhotoUpload(database, memory, { requestId, seq: 1, bytes: JPEG, contentType: "image/jpeg", now: new Date(plus(now, 2000)) });
  assert.equal(failed.status, 500);
  const body = await failed.json();
  assert.equal(body.error, "Photo could not be saved");
  assert.match(body.detail, /disk I\/O/);
});
