// v1.6.49: Verify queue is a current Verify label or known low GP/hr. Unknown GP is not low.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_VERSION } from "../app/lib/version.ts";
import { GP_PER_HOUR_MINIMUM } from "../app/lib/goals.ts";
import { isVerifyLabel } from "../app/lib/tekmetric-webhook.ts";
import {
  enrollLowGpEstimates,
  planVerifyCleanup,
  runVerifyCleanup,
  storeVerifyLabelReads,
} from "../app/lib/verify-cleanup.ts";
import {
  gradedGpPerHour,
  isIncomingVerifyLabel,
  isLowGpPerHour,
  selectVerifyQueue,
} from "../app/lib/verify-queue.ts";
import { ensureSchema } from "../db/ensure-schema.ts";
import shopTargets from "../reader/shop_targets.json" with { type: "json" };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function read(relative) {
  return readFile(path.join(root, relative), "utf8");
}

function asD1(sqlite = new DatabaseSync(":memory:")) {
  const d1 = {
    prepare(sql) {
      let bound = [];
      const statement = {
        bind(...params) {
          bound = params;
          return statement;
        },
        async run() {
          const result = sqlite.prepare(sql).run(...bound);
          return { success: true, meta: { changes: result.changes, last_row_id: result.lastInsertRowid } };
        },
        async first() {
          return sqlite.prepare(sql).get(...bound) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...bound) };
        },
      };
      return statement;
    },
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
  return { sqlite, d1 };
}

function pending(overrides) {
  return {
    id: 1,
    roNumber: "100",
    customer: "Taylor",
    vehicle: "Truck",
    serviceWriter: "Kody",
    amount: 0,
    currentLabel: "",
    currentLabelSource: "",
    currentLabelReadAt: null,
    estimateGpPerHour: null,
    ...overrides,
  };
}

test("build is v1.6.49 or later and the GP floor still comes from shop targets", () => {
  assert.match(APP_VERSION, /^v1\.6\.(49|[5-9]\d)$/);
  assert.equal(GP_PER_HOUR_MINIMUM, shopTargets.gpPerHourMinimum);
  assert.equal(GP_PER_HOUR_MINIMUM, 150);
  assert.equal(isLowGpPerHour(149.99), true);
  assert.equal(isLowGpPerHour(150), false);
  assert.equal(isLowGpPerHour(0), false);
  assert.equal(isLowGpPerHour(null), false);
  assert.equal(isIncomingVerifyLabel("Verify Parts&Labor"), isVerifyLabel("Verify Parts&Labor"));
  assert.equal(isIncomingVerifyLabel("Verified/Send Estimate"), false);
});

test("audit GP matches on digits and a missing audit is not graded", () => {
  assert.equal(gradedGpPerHour("100", [{ roNumber: "RO#100", grossProfitPerHour: 120.5 }], null), 120.5);
  assert.equal(gradedGpPerHour("100", [{ roNumber: "100", grossProfitPerHour: 0 }], 80), null);
  assert.equal(gradedGpPerHour("100", [], 80), 80);
  assert.equal(gradedGpPerHour("100", [], 0), null);
});

test("queue membership is label, low GP, both, or not graded", () => {
  const audits = [
    { roNumber: "1", grossProfitPerHour: 120 },
    { roNumber: "2", grossProfitPerHour: 190 },
  ];
  const records = [
    { id: 1, status: "pending", roNumber: "1", estimateGpPerHour: null },
    { id: 2, status: "pending", roNumber: "2", estimateGpPerHour: null },
    { id: 3, status: "pending", roNumber: "3", estimateGpPerHour: null, currentLabel: "Verify", currentLabelSource: "ro-page", currentLabelReadAt: "2026-12-08T18:00:00Z" },
    { id: 4, status: "pending", roNumber: "4", estimateGpPerHour: 110, currentLabel: "Verify Parts/Labor", currentLabelSource: "webhook", currentLabelReadAt: "2026-12-08T18:00:00Z" },
    { id: 5, status: "pending", roNumber: "5", estimateGpPerHour: null, currentLabel: "In-Progress", currentLabelSource: "job-board", currentLabelReadAt: "2026-12-01T00:00:00Z" },
    { id: 6, status: "verified", roNumber: "6", estimateGpPerHour: 10 },
    { id: 7, status: "pending", roNumber: "7", estimateGpPerHour: null },
  ];
  const board = [
    { roNumber: "1", label: "In-Progress" },
    { roNumber: "7", label: "Verify" },
  ];
  const queue = selectVerifyQueue(records, audits, board);
  const byRo = Object.fromEntries(queue.map((item) => [item.roNumber, item.queueReason]));
  assert.deepEqual(byRo, {
    1: "lowGp",
    2: "notGraded",
    3: "label",
    4: "both",
    5: "notGraded",
    7: "label",
  });
  assert.equal(queue.find((item) => item.roNumber === "4").gradedGpPerHour, 110);
});

test("cleanup clears only a confirmed non-Verify label and flags known low GP", () => {
  const board = new Map([["38775", "Verify"], ["38800", "In-Progress"], ["38810", "Unlabeled"]]);
  const plan = planVerifyCleanup({
    day: "2026-12-08",
    boardLabels: board,
    audits: [
      { roNumber: "38800", grossProfitPerHour: 120.5 },
      { roNumber: "38810", grossProfitPerHour: 0 },
    ],
    pending: [
      pending({ id: 1, roNumber: "38775" }),
      pending({ id: 2, roNumber: "38800", customer: "Jordan" }),
      pending({ id: 3, roNumber: "38810" }),
      pending({ id: 4, roNumber: "39000", currentLabel: "Needs Estimate", currentLabelSource: "ro-page", currentLabelReadAt: "2026-12-08T20:00:00Z", estimateGpPerHour: 90 }),
      pending({ id: 5, roNumber: "39100", currentLabel: "In-Progress", currentLabelSource: "job-board", currentLabelReadAt: "2026-09-30T00:00:00Z" }),
      pending({ id: 6, roNumber: "39200" }),
    ],
  });
  assert.deepEqual(plan.keep.map((item) => item.roNumber), ["38775"]);
  assert.deepEqual(plan.skip.map((item) => item.roNumber), ["39100", "39200"]);
  assert.deepEqual(plan.clear.map((item) => item.roNumber), ["38800", "38810", "39000"]);
  const low = plan.clear.filter((item) => item.low);
  assert.deepEqual(low.map((item) => item.roNumber), ["38800", "39000"]);
  assert.match(low[0].note, /^auto-cleared 2026-12-08: no Verify label in Tekmetric; low GP\/hr \$120\.50$/);
  assert.equal(plan.clear.find((item) => item.roNumber === "38810").note, "auto-cleared 2026-12-08: no Verify label in Tekmetric");
});

test("cleanup is idempotent, skips unconfirmed labels, and keeps the low-GP flag", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  const insert = sqlite.prepare(`INSERT INTO ro_verification_cycles
    (ro_number, customer, vehicle, service_writer, amount, section, diagnosed_at, status, last_seen_at)
    VALUES (?, 'Taylor', 'Truck', 'Kody', 0, 'work-in-progress', '2026-09-30T12:00:00Z', 'pending', '2026-09-30T12:00:00Z')`);
  insert.run("38775");
  insert.run("38800");
  insert.run("39999");
  sqlite.prepare(`INSERT INTO job_board_snapshots (repair_orders_json, captured_at) VALUES (?, ?)`)
    .run(JSON.stringify([
      { roNumber: "38775", label: "Verify" },
      { roNumber: "38800", label: "In-Progress" },
    ]), "2026-12-08T18:00:00Z");
  sqlite.prepare(`INSERT INTO ticket_audit_snapshots (report_date, audits_json, captured_at) VALUES (?, ?, ?)`)
    .run("2026-12-08", JSON.stringify([{ roNumber: "RO#38800", grossProfitPerHour: 118 }]), "2026-12-08T19:00:00Z");

  const first = await runVerifyCleanup(d1, new Date("2026-12-09T01:30:00Z"));
  assert.equal(first.day, "2026-12-08");
  assert.equal(first.cleared, 1);
  assert.equal(first.skipped, 1);
  assert.equal(first.kept, 1);
  assert.equal(first.lowGpCleared.length, 1);
  assert.equal(first.lowGpCleared[0].roNumber, "38800");
  assert.equal(first.lowGpCleared[0].gradeNote, "low GP/hr $118.00");
  assert.equal(first.lowGpFlagged.length, 1);

  const row = sqlite.prepare("SELECT status, verification_note, verified_by FROM ro_verification_cycles WHERE ro_number = '38800'").get();
  assert.equal(row.status, "cleared");
  assert.equal(row.verified_by, "auto-clear");
  assert.match(row.verification_note, /auto-cleared 2026-12-08: no Verify label in Tekmetric; low GP\/hr \$118\.00/);
  assert.equal(sqlite.prepare("SELECT status FROM ro_verification_cycles WHERE ro_number = '39999'").get().status, "pending");
  assert.equal(sqlite.prepare("SELECT status FROM ro_verification_cycles WHERE ro_number = '38775'").get().status, "pending");

  const second = await runVerifyCleanup(d1, new Date("2026-12-09T02:00:00Z"));
  assert.equal(second.cleared, 0);
  assert.equal(second.skipped, 1);
  assert.equal(second.lowGpCleared.length, 0);
  assert.equal(second.lowGpFlagged.length, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ro_verification_cycles").get().n, 3);
});

test("a direct label read can clear an RO the job board does not show", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  sqlite.prepare(`INSERT INTO ro_verification_cycles
    (ro_number, customer, vehicle, service_writer, amount, section, diagnosed_at, status, last_seen_at, detail_url)
    VALUES ('40001', 'Taylor', 'Truck', 'Kody', 0, 'work-in-progress', '2026-10-01T12:00:00Z', 'pending', '2026-10-01T12:00:00Z',
      'https://shop.tekmetric.com/admin/shop/4326/repair-orders/366529871')`).run();
  const stored = await storeVerifyLabelReads(d1, [
    { roNumber: "40001", label: "", labelRead: false, gpRead: false },
    { roNumber: "40001", label: "Needs Estimate", labelRead: true, gpPerHour: 95.5, gpRead: true },
  ], "2026-12-08T21:00:00Z");
  assert.equal(stored, 1);
  const report = await runVerifyCleanup(d1, new Date("2026-12-09T03:00:00Z"));
  assert.equal(report.cleared, 1);
  assert.equal(report.skipped, 0);
  assert.equal(report.lowGpCleared[0].gpPerHour, 95.5);
});

test("low GP enrolls a new estimate and does not reopen an auto-cleared RO", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  sqlite.prepare(`INSERT INTO ro_verification_cycles
    (ro_number, customer, vehicle, service_writer, amount, section, diagnosed_at, status, verified_by, verification_note, last_seen_at)
    VALUES ('38800', 'Jordan', 'Car', 'Kody', 0, 'estimates', '2026-09-30T12:00:00Z', 'cleared', 'auto-clear',
      'auto-cleared 2026-12-08: no Verify label in Tekmetric', '2026-12-08T18:00:00Z')`).run();
  const enrolled = await enrollLowGpEstimates(d1, [
    { roNumber: "38800", grossProfitPerHour: 80, customer: "Jordan" },
    { roNumber: "41000", grossProfitPerHour: 140, customer: "Avery", vehicle: "Honda", serviceWriter: "Pat" },
    { roNumber: "41001", grossProfitPerHour: 180, customer: "Riley" },
    { roNumber: "41002", grossProfitPerHour: 0, customer: "Sam" },
  ], "2026-12-08T22:00:00Z");
  assert.equal(enrolled, 1);
  assert.equal(sqlite.prepare("SELECT status FROM ro_verification_cycles WHERE ro_number = '38800'").get().status, "cleared");
  assert.match(sqlite.prepare("SELECT verification_note FROM ro_verification_cycles WHERE ro_number = '38800'").get().verification_note, /low GP\/hr \$80\.00/);
  assert.equal(sqlite.prepare("SELECT status FROM ro_verification_cycles WHERE ro_number = '41000'").get().status, "pending");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ro_verification_cycles WHERE ro_number = '41001'").get().n, 0);
  const again = await enrollLowGpEstimates(d1, [{ roNumber: "41000", grossProfitPerHour: 140 }], "2026-12-08T23:00:00Z");
  assert.equal(again, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ro_verification_cycles WHERE ro_number = '41000'").get().n, 1);
  sqlite.prepare(`INSERT INTO job_board_snapshots (repair_orders_json, captured_at) VALUES (?, ?)`)
    .run(JSON.stringify([{ roNumber: "41000", label: "In-Progress" }]), "2026-12-08T23:30:00Z");
  const report = await runVerifyCleanup(d1, new Date("2026-12-09T04:00:00Z"));
  assert.equal(report.cleared, 0);
  assert.equal(sqlite.prepare("SELECT status FROM ro_verification_cycles WHERE ro_number = '41000'").get().status, "pending");
});

test("cleanup route is guarded and the reader label pass does not approve or pay", async () => {
  const route = await read("app/api/verifications/cleanup/route.ts");
  const reader = await read("reader/reader.py");
  const cleanup = await read("app/lib/verify-cleanup.ts");
  assert.match(route, /botAuth/);
  assert.match(route, /requireApiUser/);
  assert.match(route, /TECH_BOARD_BOT_KEY/);
  assert.doesNotMatch(route, /TEKMETRIC_WEBHOOK|approve|authorize/);
  assert.doesNotMatch(cleanup, /ro_diagnosis_watch/);
  const start = reader.indexOf("def sync_verify_label_checks");
  const end = reader.indexOf("def sync_tekmetric_label_jobs");
  const fn = reader.slice(start, end);
  assert.match(fn, /Does not approve, authorize, send, or pay/);
  assert.doesNotMatch(fn, /work_approved|authorize\(|send_for_payment|payment link/i);
  const jobBoard = await read("app/api/job-board/route.ts");
  assert.match(jobBoard, /if \(!pendingId && verifyTagged\)/);
  assert.doesNotMatch(jobBoard, /diagnosisCompleted/);
});
