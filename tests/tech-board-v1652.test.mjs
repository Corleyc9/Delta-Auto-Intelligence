// v1.6.52: Job Board reads stop scanning every snapshot blob, and the Pi sees which camera seqs are stored.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../app/lib/version.ts";
import {
  JOB_BOARD_KEEP,
  LATEST_JOB_BOARD_SQL,
  PRUNE_JOB_BOARD_SQL,
  pickLatestJobBoard,
} from "../app/lib/latest-job-board.ts";
import { BAYSCAN_SQL, ensureBayScanJobShape, listRequestPhotoSeqs, saveScan } from "../app/tech-board/bayscan-store.ts";
import { DEFAULT_BAYSCAN_CLAIM_LIMIT, claimBayScanAttachJobs } from "../app/tech-board/bayscan-jobs.ts";
import { getPhotoRequestView, postPhotoBot, postPhotoRequest } from "../app/tech-board/bayscan-photo.ts";
import { parseScan } from "../app/tech-board/bayscan.ts";

const VIN = "1GTR1VE05CZ123456";

function d1(sqlite = new DatabaseSync(":memory:")) {
  const counts = { photoCounts: 0 };
  const stmt = (sql, values = []) => ({
    bind: (...v) => stmt(sql, v),
    run: async () => sqlite.prepare(sql).run(...values),
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
  });
  return {
    counts,
    sqlite,
    prepare(sql) {
      if (String(sql).startsWith("SELECT COUNT(*) AS n FROM bayscan_photos")) counts.photoCounts += 1;
      return stmt(sql);
    },
    batch: async (list) => { for (const item of list) await item.run(); },
  };
}

async function photoDb() {
  const database = d1();
  for (const sql of BAYSCAN_SQL) await database.prepare(sql).run();
  return database;
}

test("build is v1.6.52 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(5[2-9]|[6-9]\d)$/);
});

test("the latest Job Board read uses the primary key and skips an empty payload", () => {
  assert.doesNotMatch(LATEST_JOB_BOARD_SQL, /repair_orders_json\s*<>/);
  assert.match(LATEST_JOB_BOARD_SQL, /ORDER BY id DESC LIMIT 8/);
  const picked = pickLatestJobBoard([
    { id: 9, repair_orders_json: "[]" },
    { id: 8, repair_orders_json: "" },
    { id: 7, repair_orders_json: JSON.stringify([{ roNumber: "38001" }]) },
  ]);
  assert.equal(picked.id, 7);
  assert.equal(pickLatestJobBoard([{ repair_orders_json: "[]" }]), null);
});

test("each sync deletes at most 25 snapshots and keeps the newest 48", () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE job_board_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, repair_orders_json TEXT NOT NULL, captured_at TEXT NOT NULL)`);
  const insert = sqlite.prepare(`INSERT INTO job_board_snapshots (repair_orders_json, captured_at) VALUES ('[{"roNumber":"1"}]', ?)`);
  for (let i = 0; i < 80; i += 1) insert.run(`2026-12-01T00:${String(i).padStart(2, "0")}:00Z`);
  sqlite.exec(PRUNE_JOB_BOARD_SQL);
  assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM job_board_snapshots`).get().n, 80 - 25);
  assert.equal(sqlite.prepare(`SELECT MIN(id) AS id FROM job_board_snapshots`).get().id, 26);
  while (sqlite.prepare(`SELECT COUNT(*) AS n FROM job_board_snapshots`).get().n > JOB_BOARD_KEEP) sqlite.exec(PRUNE_JOB_BOARD_SQL);
  assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM job_board_snapshots`).get().n, JOB_BOARD_KEEP);
  assert.equal(sqlite.prepare(`SELECT MAX(id) AS id FROM job_board_snapshots`).get().id, 80);
  sqlite.exec(PRUNE_JOB_BOARD_SQL);
  assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM job_board_snapshots`).get().n, JOB_BOARD_KEEP);
});

test("photo status returns the stored camera seqs and a fresh claim does not count photos", async () => {
  const database = await photoDb();
  const now = new Date("2026-11-17T15:00:00.000Z");
  const scanId = await saveScan(database, parseScan({ deviceId: "bay1", vin: VIN, scannedAt: now.toISOString(), modules: [] }), "", 0, now.toISOString());
  const created = await postPhotoRequest(database, { clientId: "press-1", requestedAt: now.toISOString(), vin: VIN, ageSec: 0, scanId }, "bay1", now);
  const body = await created.json();
  assert.equal(created.status, 200);
  await database.prepare(`INSERT INTO bayscan_photos (scan_id, request_id, seq, file_key, filename, content_type, bytes, captured_at, created_at)
    VALUES (?, ?, 4, 'r2/4', 'cam4.jpg', 'image/jpeg', 10, ?, ?)`).bind(scanId, body.requestId, now.toISOString(), now.toISOString()).run();
  await database.prepare(`INSERT INTO bayscan_photos (scan_id, request_id, seq, file_key, filename, content_type, bytes, captured_at, created_at)
    VALUES (?, ?, 1, 'r2/1', 'bay.jpg', 'image/jpeg', 10, ?, ?)`).bind(scanId, body.requestId, now.toISOString(), now.toISOString()).run();
  assert.deepEqual(await listRequestPhotoSeqs(database, body.requestId), [1, 4]);
  const view = await (await getPhotoRequestView(database, body.requestId, "bay1", now)).json();
  assert.equal(view.photos, 2);
  assert.deepEqual(view.seqs, [1, 4]);
  assert.equal(view.requestId, body.requestId);
  assert.equal(view.scanId, scanId);
  assert.equal(view.error, "");

  database.counts.photoCounts = 0;
  const claim = await postPhotoBot(database, { action: "claim" }, now);
  assert.equal(claim.status, 200);
  assert.equal(database.counts.photoCounts, 0, "a fresh claim does not count photos on every open request");
  const staleAt = new Date(now.getTime() - 4 * 60 * 1000).toISOString();
  await database.prepare(`UPDATE bayscan_photo_requests SET created_at = ?, status = 'pending', claimed_at = NULL, attempts = 0 WHERE id = ?`)
    .bind(staleAt, body.requestId).run();
  await postPhotoBot(database, { action: "claim" }, now);
  assert.ok(database.counts.photoCounts >= 1);
});

test("a default claim takes a report and four photos, oldest first", async () => {
  assert.equal(DEFAULT_BAYSCAN_CLAIM_LIMIT, 10);
  const database = await photoDb();
  await ensureBayScanJobShape(database);
  const now = "2026-12-09T16:00:00.000Z";
  await database.prepare(`INSERT INTO board_bayscan_jobs
    (scan_id, ro_number, file_key, filename, content_type, kind, status, attempts, next_attempt_at, created_at, updated_at)
    VALUES (1, '38875', 'r2/report', 'report.pdf', 'application/pdf', 'report', 'pending', 0, '', ?, ?)`).bind(now, now).run();
  for (let seq = 1; seq <= 4; seq += 1) {
    await database.prepare(`INSERT INTO board_bayscan_jobs
      (scan_id, ro_number, file_key, filename, content_type, kind, photo_id, status, attempts, next_attempt_at, created_at, updated_at)
      VALUES (1, '38875', ?, ?, 'image/jpeg', 'photo', ?, 'pending', 0, '', ?, ?)`).bind(`r2/${seq}`, `cam-${seq}.jpg`, seq, now, now).run();
  }
  for (let extra = 0; extra < 7; extra += 1) {
    await database.prepare(`INSERT INTO board_bayscan_jobs
      (scan_id, ro_number, file_key, filename, content_type, kind, status, attempts, next_attempt_at, created_at, updated_at)
      VALUES (?, '38880', 'r2/later', 'later.pdf', 'application/pdf', 'report', 'pending', 0, '', ?, ?)`).bind(2 + extra, now, now).run();
  }
  const claimed = await claimBayScanAttachJobs(database, { nowIso: now });
  assert.equal(claimed.length, 10);
  assert.deepEqual(claimed.slice(0, 5).map((job) => job.roNumber), ["38875", "38875", "38875", "38875", "38875"]);
  assert.deepEqual(claimed.map((job) => job.id), [...claimed.map((job) => job.id)].sort((a, b) => a - b));
  assert.equal(claimed[0].kind, "report");
  assert.deepEqual(claimed.slice(1, 5).map((job) => job.photoId), [1, 2, 3, 4]);
  const rest = await claimBayScanAttachJobs(database, { nowIso: now });
  assert.equal(rest.length, 2);
  assert.ok(rest.every((job) => job.id > claimed[claimed.length - 1].id));
});

test("the reader does not ask for fewer than 10 Bay Scan attach jobs", () => {
  const reader = readFileSync(new URL("../reader/reader.py", import.meta.url), "utf8");
  for (const call of reader.matchAll(/\/api\/bayscan\/attach[\s\S]{0,500}/g)) {
    const limit = call[0].match(/["']limit["']\s*:\s*(\d+)/);
    if (limit) assert.ok(Number(limit[1]) >= 10, `reader Bay Scan claim limit is ${limit[1]}`);
  }
});

test("photo lookups that the claim and the board repeat are indexed", () => {
  const sql = BAYSCAN_SQL.join("\n");
  assert.match(sql, /bayscan_photo_requests_status_idx ON bayscan_photo_requests \(status, id\)/);
  assert.match(sql, /bayscan_photos_request_seq_idx ON bayscan_photos \(request_id, seq\)/);
  assert.match(sql, /board_bayscan_scans_status_idx ON board_bayscan_scans \(status, id\)/);
  const store = readFileSync(new URL("../app/tech-board/bayscan-store.ts", import.meta.url), "utf8");
  assert.match(store, /SELECT seq FROM bayscan_photos WHERE request_id = \? ORDER BY seq/);
  assert.doesNotMatch(store, /SELECT id, scan_id, attach_status, attach_error FROM bayscan_photos ORDER BY id ASC/);
});
