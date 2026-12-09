// v1.6.50: one-time Verify reset. Keep ROs first seen on or after 2026-12-06 Central,
// or currently confirmed as Verify. Older pending cycles are cleared and do not return as not graded.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_VERSION } from "../app/lib/version.ts";
import { GP_PER_HOUR_GOAL, GP_PER_HOUR_MINIMUM, WEEKLY_HOURS_SOLD_GOAL } from "../app/lib/goals.ts";
import {
  VERIFY_RESET_NOTE,
  enrollLowGpEstimates,
  readNotGradedBefore,
  runVerifyReset,
} from "../app/lib/verify-cleanup.ts";
import { isBeforeVerifyCutoff, selectVerifyQueue } from "../app/lib/verify-queue.ts";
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

function insertCycle(sqlite, ro, diagnosedAt, extra = {}) {
  sqlite.prepare(`INSERT INTO ro_verification_cycles
    (ro_number, customer, vehicle, service_writer, amount, section, diagnosed_at, status, last_seen_at,
     current_label, current_label_source, current_label_read_at, estimate_gp_per_hour, first_seen_at)
    VALUES (?, ?, 'Truck', 'Kody', ?, 'work-in-progress', ?, 'pending', ?, ?, ?, ?, ?, ?)`)
    .run(
      ro,
      extra.customer || "Taylor",
      extra.amount ?? 0,
      diagnosedAt,
      diagnosedAt,
      extra.currentLabel || "",
      extra.currentLabelSource || "",
      extra.currentLabelReadAt ?? null,
      extra.gp ?? null,
      extra.firstSeenAt ?? null,
    );
}

test("build is v1.6.50 or later and the GP bands and labor rate are unchanged", async () => {
  assert.match(APP_VERSION, /^v1\.6\.(50|[5-9]\d)$/);
  assert.equal(GP_PER_HOUR_MINIMUM, 150);
  assert.equal(GP_PER_HOUR_GOAL, 190);
  assert.equal(shopTargets.gpPerHourMinimum, 150);
  assert.equal(shopTargets.gpPerHourGoal, 190);
  assert.equal(WEEKLY_HOURS_SOLD_GOAL, 175);
  assert.match(await read("app/api/delta-ai-audits/route.ts"), /\$175\.00\/hr/);
});

test("cutoff compares Central days and a missing time counts as before it", () => {
  assert.equal(isBeforeVerifyCutoff("2026-12-06T06:00:00.000Z", "2026-12-06"), false);
  assert.equal(isBeforeVerifyCutoff("2026-12-06T05:59:59.000Z", "2026-12-06"), true);
  assert.equal(isBeforeVerifyCutoff("2026-09-30T16:00:00.000Z", "2026-12-06"), true);
  assert.equal(isBeforeVerifyCutoff("", "2026-12-06"), true);
  assert.equal(isBeforeVerifyCutoff("2026-09-30T16:00:00.000Z", null), false);
});

test("reset clears old pending cycles, keeps recent and confirmed Verify, and lists low GP", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  insertCycle(sqlite, "30001", "2026-09-30T16:00:00.000Z");
  insertCycle(sqlite, "30002", "2026-10-15T16:00:00.000Z", { gp: 120.5, customer: "Jordan" });
  insertCycle(sqlite, "30003", "2026-11-01T16:00:00.000Z", { gp: 150 });
  insertCycle(sqlite, "30004", "2026-11-02T16:00:00.000Z", { gp: 149.99, customer: "Avery" });
  insertCycle(sqlite, "30005", "2026-12-06T05:00:00.000Z");
  insertCycle(sqlite, "30006", "2026-12-06T06:00:00.000Z");
  insertCycle(sqlite, "30007", "2026-12-09T15:00:00.000Z");
  insertCycle(sqlite, "30008", "2026-09-30T16:00:00.000Z");
  insertCycle(sqlite, "30009", "2026-09-30T16:00:00.000Z", {
    currentLabel: "Verify Parts&Labor",
    currentLabelSource: "ro-page",
    currentLabelReadAt: "2026-12-01T18:00:00.000Z",
  });
  insertCycle(sqlite, "30010", "2026-09-30T16:00:00.000Z", {
    currentLabel: "Verify Parts/Labor",
    currentLabelSource: "webhook",
    currentLabelReadAt: "2026-12-01T18:00:00.000Z",
  });
  insertCycle(sqlite, "30011", "2026-09-30T16:00:00.000Z", {
    currentLabel: "In-Progress",
    currentLabelSource: "ro-page",
    currentLabelReadAt: "2026-12-01T18:00:00.000Z",
    gp: 80,
  });
  insertCycle(sqlite, "30012", "2026-09-30T16:00:00.000Z", {
    currentLabel: "Verified/Send Estimate",
    currentLabelSource: "webhook",
    currentLabelReadAt: "2026-12-01T18:00:00.000Z",
  });
  sqlite.prepare(`INSERT INTO job_board_snapshots (repair_orders_json, captured_at) VALUES (?, ?)`)
    .run(JSON.stringify([
      { roNumber: "30008", label: "Verify" },
      { roNumber: "30006", label: "Needs Estimate" },
    ]), "2026-12-09T15:00:00.000Z");
  sqlite.prepare(`INSERT INTO ticket_audit_snapshots (report_date, audits_json, captured_at) VALUES (?, ?, ?)`)
    .run("2026-12-09", JSON.stringify([
      { roNumber: "RO#30002", grossProfitPerHour: 120.5 },
      { roNumber: "30011", grossProfitPerHour: 80 },
    ]), "2026-12-09T15:00:00.000Z");

  const first = await runVerifyReset(d1, "2026-12-06", new Date("2026-12-09T16:00:00.000Z"));
  assert.equal(first.mode, "reset");
  assert.equal(first.day, "2026-12-09");
  assert.equal(first.keepCreatedSince, "2026-12-06");
  assert.equal(first.dateField, "diagnosed_at");
  assert.match(first.dateFieldDetail, /diagnosed_at/);
  assert.match(first.dateFieldDetail, /enteredQueueAt/);
  assert.equal(first.cleared, 7);
  assert.deepEqual(first.keptByReason, { recent: 2, verifyLabel: 3 });
  assert.equal(first.kept, 5);
  assert.deepEqual(first.lowGpCleared.map((item) => item.roNumber), ["30011", "30002", "30004"]);
  const lowByRo = Object.fromEntries(first.lowGpCleared.map((item) => [item.roNumber, item]));
  assert.equal(lowByRo["30002"].gradeNote, "low GP/hr $120.50");
  assert.equal(lowByRo["30002"].gpPerHour, 120.5);
  assert.equal(lowByRo["30004"].gradeNote, "low GP/hr $149.99");
  assert.equal(lowByRo["30011"].gpPerHour, 80);

  const cleared = sqlite.prepare("SELECT ro_number, status, verified_by, verification_note FROM ro_verification_cycles WHERE status = 'cleared' ORDER BY ro_number").all();
  assert.deepEqual(cleared.map((row) => row.ro_number), ["30001", "30002", "30003", "30004", "30005", "30011", "30012"]);
  for (const row of cleared) {
    assert.equal(row.verified_by, "reset");
    assert.equal(row.verification_note, VERIFY_RESET_NOTE);
    assert.equal(row.status, "cleared");
  }
  const kept = sqlite.prepare("SELECT ro_number FROM ro_verification_cycles WHERE status = 'pending' ORDER BY ro_number").all();
  assert.deepEqual(kept.map((row) => row.ro_number), ["30006", "30007", "30008", "30009", "30010"]);
  assert.equal(await readNotGradedBefore(d1), "2026-12-06");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ro_verification_cycles").get().n, 12);

  const second = await runVerifyReset(d1, "2026-12-06", new Date("2026-12-09T18:00:00.000Z"));
  assert.equal(second.cleared, 0);
  assert.deepEqual(second.lowGpCleared, []);
  assert.deepEqual(second.keptByReason, { recent: 2, verifyLabel: 3 });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ro_verification_cycles WHERE status = 'cleared'").get().n, 7);
  assert.equal(sqlite.prepare("SELECT verification_note FROM ro_verification_cycles WHERE ro_number = '30001'").get().verification_note, VERIFY_RESET_NOTE);
});

test("old not-graded cycles stay out and a new RO still follows the normal rule", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  insertCycle(sqlite, "31001", "2026-09-30T16:00:00.000Z");
  insertCycle(sqlite, "31002", "2026-12-08T18:00:00.000Z", { gp: 140 });
  insertCycle(sqlite, "31003", "2026-12-09T15:00:00.000Z");
  await runVerifyReset(d1, "2026-12-06", new Date("2026-12-09T16:00:00.000Z"));

  insertCycle(sqlite, "31004", "2026-12-09T17:00:00.000Z", { firstSeenAt: "2026-09-30T16:00:00.000Z" });
  insertCycle(sqlite, "31005", "2026-12-09T17:00:00.000Z", {
    firstSeenAt: "2026-09-30T16:00:00.000Z",
    gp: 90,
  });
  insertCycle(sqlite, "31006", "2026-12-09T17:00:00.000Z", {
    firstSeenAt: "2026-09-30T16:00:00.000Z",
    currentLabel: "Verify",
    currentLabelSource: "webhook",
    currentLabelReadAt: "2026-12-09T17:00:00.000Z",
  });
  insertCycle(sqlite, "31007", "2026-12-09T18:00:00.000Z");

  const records = sqlite.prepare("SELECT * FROM ro_verification_cycles").all().map((row) => ({
    status: row.status,
    roNumber: row.ro_number,
    diagnosedAt: row.diagnosed_at,
    firstSeenAt: row.first_seen_at,
    currentLabel: row.current_label,
    currentLabelSource: row.current_label_source,
    currentLabelReadAt: row.current_label_read_at,
    estimateGpPerHour: row.estimate_gp_per_hour,
  }));
  const queue = selectVerifyQueue(records, [], [], "2026-12-06");
  assert.deepEqual(queue.map((item) => item.roNumber).sort(), ["31002", "31003", "31006", "31007"]);
  assert.equal(queue.find((item) => item.roNumber === "31002").queueReason, "lowGp");
  assert.equal(queue.find((item) => item.roNumber === "31003").queueReason, "notGraded");
  assert.equal(queue.find((item) => item.roNumber === "31006").queueReason, "label");
  assert.equal(queue.find((item) => item.roNumber === "31007").queueReason, "notGraded");

  const enrolled = await enrollLowGpEstimates(d1, [
    { roNumber: "31001", grossProfitPerHour: 70, customer: "Old" },
    { roNumber: "31008", grossProfitPerHour: 110, customer: "New", vehicle: "Honda", serviceWriter: "Pat" },
    { roNumber: "31009", grossProfitPerHour: 180, customer: "Fine" },
  ], "2026-12-09T19:00:00.000Z");
  assert.equal(enrolled, 1);
  assert.equal(sqlite.prepare("SELECT status FROM ro_verification_cycles WHERE ro_number = '31001'").get().status, "cleared");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM ro_verification_cycles WHERE ro_number = '31001'").get().n, 1);
  assert.equal(sqlite.prepare("SELECT status, queue_origin FROM ro_verification_cycles WHERE ro_number = '31008'").get().status, "pending");
  assert.equal(sqlite.prepare("SELECT queue_origin FROM ro_verification_cycles WHERE ro_number = '31008'").get().queue_origin, "low-gp");
  const again = await enrollLowGpEstimates(d1, [{ roNumber: "31008", grossProfitPerHour: 110 }], "2026-12-09T20:00:00.000Z");
  assert.equal(again, 0);
});

test("reset route, screens, and reader flag stay inside the reset rules", async () => {
  const route = await read("app/api/verifications/cleanup/route.ts");
  const cleanup = await read("app/lib/verify-cleanup.ts");
  const page = await read("app/page.tsx");
  const pulse = await read("app/lib/bot-pulse.ts");
  const overview = await read("app/components/views/OverviewView.tsx");
  const verifyView = await read("app/components/views/VerifyQueueView.tsx");
  const reader = await read("reader/reader.py");
  const config = await read("reader/config.py");
  assert.match(route, /botAuth/);
  assert.match(route, /requireApiUser/);
  assert.match(route, /TECH_BOARD_BOT_KEY/);
  assert.match(route, /mode === "reset"/);
  assert.match(route, /keepCreatedSince/);
  assert.match(route, /runVerifyReset/);
  assert.match(route, /runVerifyCleanup/);
  assert.doesNotMatch(route, /approve|authorize|send_for_payment|TEKMETRIC_WEBHOOK/);
  const resetStart = cleanup.indexOf("export async function runVerifyReset");
  const resetFn = cleanup.slice(resetStart, cleanup.indexOf("type AuditGrade"));
  assert.doesNotMatch(resetFn, /fetch\(|tekmetric\.com|approve\(|authorize\(/);
  assert.match(page, /selectVerifyQueue\(verificationRecords, ticketAudits, repairOrders, notGradedBefore\)/);
  assert.match(overview, /verifyQueue/);
  assert.match(verifyView, /verifyQueue/);
  assert.match(pulse, /notGradedBefore/);
  assert.match(pulse, /selectVerifyQueue\(/);
  assert.match(config, /DEFAULT_VERIFY_OFFBOARD_LABEL_CHECKS = False/);
  assert.match(reader, /if not config\.verify_offboard_label_checks:\s+return 0/);
  assert.match(reader, /if config\.verify_offboard_label_checks:/);
  const start = reader.indexOf("def sync_verify_label_checks");
  const end = reader.indexOf("def sync_tekmetric_label_jobs");
  const fn = reader.slice(start, end);
  assert.doesNotMatch(fn, /work_approved|authorize\(|send_for_payment|payment link/i);
  assert.equal(fn.indexOf("return 0"), fn.indexOf("page.goto") === -1 ? fn.indexOf("return 0") : Math.min(fn.indexOf("return 0"), fn.indexOf("page.goto")));
  assert.ok(fn.indexOf("return 0") < fn.indexOf("page.goto"));
});
