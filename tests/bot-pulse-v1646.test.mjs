// v1.6.46: read-only shop pulse for the GM assistant bot.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { previousBusinessDay } from "../app/lib/calendar.ts";
import { buildBotPulse, loadBotPulse } from "../app/lib/bot-pulse.ts";
import { buildWeeklyRollup } from "../app/lib/weekly-rollup.ts";
import { selectStoredSnapshot } from "../app/lib/snapshot-read.ts";
import { pendingVerificationRecords, verifyQueueGpPerHour } from "../app/lib/verify-queue.ts";
import { ensureSchema } from "../db/ensure-schema.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const WEEK = { start: "2026-12-02", end: "2026-12-08" };

function record(overrides) {
  return {
    id: 1,
    roNumber: "100",
    customer: "Taylor",
    vehicle: "2018 Ford F-150",
    serviceWriter: "Kody",
    detailUrl: "https://shop.tekmetric.com/admin/shop/4326/repair-orders/secret",
    amount: 420,
    section: "work-in-progress",
    diagnosedAt: "2026-12-08T15:00:00Z",
    verifyLabelSeenAt: null,
    status: "pending",
    verifiedAt: null,
    verifiedBy: null,
    verificationNote: "SECRET-NOTE",
    lastSeenAt: "2026-12-08T15:00:00Z",
    tekmetricLabelStatus: "",
    tekmetricLabelTarget: "",
    tekmetricLabelError: "",
    tekmetricLabelUpdatedAt: null,
    ...overrides,
  };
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
          return { success: true, meta: { changes: result.changes } };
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

test("build is v1.6.46 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[6-9]|[5-9]\d)$/);
});

test("previous shop day skips Saturday and Sunday", () => {
  assert.equal(previousBusinessDay("2026-12-08"), "2026-12-07");
  assert.equal(previousBusinessDay("2026-12-07"), "2026-12-04");
  assert.equal(previousBusinessDay("2026-12-06"), "2026-12-04");
  assert.equal(previousBusinessDay("2026-12-05"), "2026-12-04");
  assert.equal(previousBusinessDay("2026-12-01"), "2026-11-30");
});

test("verify queue membership and GP lookup are the Verify screen's", () => {
  const records = [
    record({ id: 1, roNumber: "1", status: "verified", diagnosedAt: "2026-12-08T18:00:00Z" }),
    record({ id: 2, roNumber: "2", status: "pending", diagnosedAt: "2026-12-08T12:00:00Z" }),
    record({ id: 3, roNumber: "3", status: "pending", diagnosedAt: "2026-12-08T16:00:00Z" }),
  ];
  assert.deepEqual(pendingVerificationRecords(records).map((item) => item.roNumber), ["2", "3"]);
  const audits = [
    { roNumber: "3", grossProfitPerHour: 10 },
    { roNumber: "3", grossProfitPerHour: 999 },
  ];
  assert.equal(verifyQueueGpPerHour("3", audits), 10);
  assert.equal(verifyQueueGpPerHour("2", audits), 0);
  const page = src("../app/page.tsx");
  const view = src("../app/components/views/VerifyQueueView.tsx");
  assert.match(page, /selectVerifyQueue\(verificationRecords, ticketAudits, repairOrders, notGradedBefore\)/);
  assert.match(view, /lowGpPhrase\(shownGp\)/);
  assert.match(view, /gpPerHourBand\(shownGp\)/);
});

test("pulse reuses the roll-up pace and does not invent missing days", () => {
  const rollup = buildWeeklyRollup({
    weekStart: WEEK.start,
    weekEnd: WEEK.end,
    shopSales: 18000,
    shopGrossProfit: 9000,
    shopHoursSold: 60,
    technicians: null,
    goalMiss: null,
    dailyDays: [
      { date: "2026-12-01", sales: 4000, grossProfit: 10000 },
      { date: "2026-12-07", sales: 2500, grossProfit: 8000 },
    ],
    today: "2026-12-08",
  });
  const pulse = buildBotPulse({
    today: "2026-12-08",
    week: WEEK,
    records: [
      record({ roNumber: "4418", amount: 900, diagnosedAt: "2026-12-08T17:00:00Z", customer: "Riley", vehicle: "2020 Honda", serviceWriter: "Ava" }),
      record({ roNumber: "4412", amount: 420, diagnosedAt: "2026-12-08T15:00:00Z" }),
      record({ roNumber: "4413", amount: 100, diagnosedAt: "2026-12-07T15:00:00Z", customer: "Jordan", serviceWriter: "Kody" }),
      record({ roNumber: "9999", status: "verified", diagnosedAt: "2026-12-08T19:00:00Z", customer: "Hidden" }),
      record({ roNumber: "4415", amount: 50, diagnosedAt: "" }),
    ],
    audits: [
      { roNumber: "4412", grossProfitPerHour: 160 },
      { roNumber: "4413", grossProfitPerHour: 149.99 },
      { roNumber: "4418", grossProfitPerHour: 190 },
      { roNumber: "4415", grossProfitPerHour: 0 },
      { roNumber: "9999", grossProfitPerHour: 10 },
    ],
    auditsReadable: true,
    weeklySnapshot: {
      startDate: WEEK.start,
      endDate: WEEK.end,
      totalSales: 18000,
      grossProfit: 9000,
      laborSales: 0,
      hoursSold: 60,
      technicians: [],
      totalROs: 0,
      aro: 0,
      carCount: 0,
      period: "weekly",
      capturedAt: "2026-12-08T22:00:00Z",
    },
    dailySnapshot: null,
    dailyDays: [
      { date: "2026-12-01", sales: 4000, grossProfit: 10000 },
      { date: "2026-12-07", sales: 2500, grossProfit: 8000 },
    ],
    hoursByDate: [
      { date: "2026-12-01", hoursSold: 40 },
      { date: "2026-12-07", hoursSold: 20 },
    ],
    lastBusinessDaySnapshot: { date: "2026-12-07", sales: 2500, grossProfit: 8000 },
  });

  assert.deepEqual(pulse.verifyQueue.map((item) => item.roNumber), ["4418", "4412", "4413", "4415"]);
  const good = pulse.verifyQueue[0];
  assert.equal(good.gpPerHour, 190);
  assert.equal(good.band, "good");
  assert.equal(good.writer, "Ava");
  assert.equal(good.estimateTotal, 900);
  assert.equal(good.reason, "notGraded");
  assert.equal(good.gradeNote, null);
  const caution = pulse.verifyQueue.find((item) => item.roNumber === "4412");
  assert.equal(caution.band, "caution");
  assert.equal(caution.gpPerHour, 160);
  assert.equal(caution.customer, "Taylor");
  const low = pulse.verifyQueue.find((item) => item.roNumber === "4413");
  assert.equal(low.band, "low");
  assert.equal(low.gpPerHour, 149.99);
  assert.equal(low.reason, "lowGp");
  assert.equal(low.gradeNote, "low GP/hr $149.99");
  const unread = pulse.verifyQueue.find((item) => item.roNumber === "4415");
  assert.equal(unread.gpPerHour, null);
  assert.equal(unread.band, "not read");
  assert.equal(unread.enteredQueueAt, null);
  assert.equal(unread.reason, "notGraded");
  assert.equal(unread.gradeNote, "not graded");

  assert.equal(pulse.breakEven.grossProfit, rollup.breakEven.storedGrossProfit);
  assert.equal(pulse.breakEven.grossProfit, 18000);
  assert.equal(pulse.breakEven.overhead, 66000);
  assert.equal(pulse.breakEven.percentCovered, (18000 / 66000) * 100);
  assert.equal(pulse.breakEven.remaining, 48000);
  assert.equal(pulse.breakEven.markerDay, 13);
  assert.equal(pulse.breakEven.calendarDay, 8);
  assert.equal(pulse.breakEven.pace, rollup.breakEven.pace);
  assert.equal(pulse.breakEven.pace, 66000 * 8 / 13);
  assert.equal(pulse.breakEven.paceStatus, "behind");
  assert.ok(pulse.breakEven.missingDays > 0);
  assert.match(pulse.breakEven.reason, /not estimated/);

  assert.equal(pulse.lastBusinessDay.date, "2026-12-07");
  assert.equal(pulse.lastBusinessDay.sales, 2500);
  assert.equal(pulse.lastBusinessDay.grossProfit, 8000);
  assert.equal(pulse.lastBusinessDay.dailyTarget, 3000);
  assert.equal(pulse.lastBusinessDay.versusTarget, -500);
  assert.equal(pulse.lastBusinessDay.met, false);
  assert.equal(pulse.lastBusinessDay.reason, null);

  assert.equal(pulse.shopGpPerHour.weekToDate.value, 150);
  assert.equal(pulse.shopGpPerHour.weekToDate.band, "caution");
  assert.equal(pulse.shopGpPerHour.weekToDate.reason, null);
  assert.equal(pulse.shopGpPerHour.monthToDate.value, 18000 / 60);
  assert.equal(pulse.shopGpPerHour.monthToDate.band, "good");
  assert.match(pulse.shopGpPerHour.monthToDate.reason, /not estimated/);

  const body = JSON.stringify(pulse);
  assert.doesNotMatch(body, /SECRET-NOTE|tekmetric\.com|Hidden/);
});

test("boundary bands, pace after day 13, and unsupported snapshots stay null", () => {
  const ahead = buildBotPulse({
    today: "2026-12-14",
    week: { start: "2026-12-09", end: "2026-12-15" },
    records: [record({ roNumber: "150", amount: 10 }), record({ roNumber: "189", amount: 10 })],
    audits: [
      { roNumber: "150", grossProfitPerHour: 150 },
      { roNumber: "189", grossProfitPerHour: 189.99 },
    ],
    auditsReadable: true,
    weeklySnapshot: {
      startDate: "2026-12-02",
      endDate: "2026-12-08",
      totalSales: 50000,
      grossProfit: 40000,
      laborSales: 0,
      hoursSold: 10,
      technicians: [],
      totalROs: 0,
      aro: 0,
      carCount: 0,
      period: "weekly",
      capturedAt: "2026-12-14T12:00:00Z",
    },
    dailySnapshot: null,
    dailyDays: [{ date: "2026-12-14", sales: 8000, grossProfit: 70000 }],
    hoursByDate: [{ date: "2026-12-14", hoursSold: 0 }],
    lastBusinessDaySnapshot: { date: "2026-12-14", sales: 1, grossProfit: 1 },
  });
  assert.equal(ahead.verifyQueue.find((item) => item.roNumber === "150").band, "caution");
  assert.equal(ahead.verifyQueue.find((item) => item.roNumber === "189").band, "caution");
  assert.equal(ahead.breakEven.pace, 66000);
  assert.equal(ahead.breakEven.paceDay, 13);
  assert.equal(ahead.breakEven.paceStatus, "ahead");
  assert.equal(ahead.breakEven.remaining, 0);
  assert.ok(ahead.breakEven.percentCovered > 100);
  assert.match(ahead.breakEven.reason, /stays at the overhead/);
  assert.equal(ahead.shopGpPerHour.weekToDate.value, null);
  assert.equal(ahead.shopGpPerHour.weekToDate.band, "not read");
  assert.match(ahead.shopGpPerHour.weekToDate.reason, /Wednesday–Tuesday/);
  assert.equal(ahead.shopGpPerHour.monthToDate.value, null);
  assert.match(ahead.shopGpPerHour.monthToDate.reason, /no hours sold/);
  assert.equal(ahead.lastBusinessDay.date, "2026-12-11");
  assert.equal(ahead.lastBusinessDay.sales, null);
  assert.match(ahead.lastBusinessDay.reason, /2026-12-11/);

  const empty = buildBotPulse({
    today: "2026-12-03",
    week: WEEK,
    records: [],
    audits: [],
    auditsReadable: false,
    weeklySnapshot: null,
    dailySnapshot: null,
    dailyDays: [],
    hoursByDate: [],
    lastBusinessDaySnapshot: null,
  });
  assert.deepEqual(empty.verifyQueue, []);
  assert.equal(empty.breakEven.grossProfit, null);
  assert.equal(empty.breakEven.percentCovered, null);
  assert.equal(empty.breakEven.remaining, null);
  assert.equal(empty.breakEven.paceStatus, null);
  assert.equal(empty.breakEven.pace, 66000 * 3 / 13);
  assert.equal(empty.breakEven.overhead, 66000);
  assert.match(empty.breakEven.reason, /unavailable/);
  assert.equal(empty.shopGpPerHour.monthToDate.value, null);
});

test("stored rows keep the newest day snapshot and the same verify list", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  const insertCycle = sqlite.prepare(`INSERT INTO ro_verification_cycles
    (ro_number, customer, vehicle, service_writer, detail_url, amount, section, diagnosed_at, status, verification_note, last_seen_at)
    VALUES (?, ?, 'Truck', 'Kody', 'https://shop.tekmetric.com/secret', ?, 'work-in-progress', ?, ?, 'SECRET-NOTE', ?)`);
  insertCycle.run("200", "Older", 100, "2026-12-07T12:00:00Z", "pending", "2026-12-07T12:00:00Z");
  insertCycle.run("100", "Newer", 250, "2026-12-08T12:00:00Z", "pending", "2026-12-08T12:00:00Z");
  insertCycle.run("300", "Done", 80, "2026-12-08T18:00:00Z", "verified", "2026-12-08T18:00:00Z");
  sqlite.prepare(`INSERT INTO ticket_audit_snapshots (report_date, audits_json, captured_at) VALUES (?, ?, ?)`).run(
    "2026-12-08",
    JSON.stringify([
      { roNumber: "100", grossProfitPerHour: 200, customer: "audit-customer", detailUrl: "https://shop.tekmetric.com/audit" },
      { roNumber: "200", grossProfitPerHour: 100 },
    ]),
    "2026-12-08T20:00:00Z",
  );
  const insertSnap = sqlite.prepare(`INSERT INTO shop_snapshots
    (start_date, end_date, total_sales, gross_profit, labor_sales, technicians_json, captured_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)`);
  const details = (period, hours) => JSON.stringify({ period, hoursSold: hours, technicians: [], totalROs: 1, aro: 0, carCount: 1 });
  insertSnap.run("2026-12-07", "2026-12-07", 1000, 100, details("daily", 5), "2026-12-07T12:00:00Z");
  insertSnap.run("2026-12-07", "2026-12-07", 3200, 1500, details("daily", 8), "2026-12-07T22:00:00Z");
  insertSnap.run("2026-12-02", "2026-12-08", 18000, 9000, details("weekly", 60), "2026-12-08T21:00:00Z");
  insertSnap.run("2026-12-01", "2026-12-01", 4000, 2000, details("daily", 10), "2026-12-01T22:00:00Z");
  insertSnap.run("2026-11-30", "2026-11-30", 2800, 900, details("daily", 4), "2026-11-30T22:00:00Z");

  const loaded = await loadBotPulse(d1, "2026-12-08", "2026-12-01");
  const pulse = buildBotPulse({ today: "2026-12-08", week: WEEK, ...loaded });
  assert.deepEqual(pulse.verifyQueue.map((item) => [item.roNumber, item.band, item.gpPerHour, item.estimateTotal]), [
    ["100", "good", 200, 250],
    ["200", "low", 100, 100],
  ]);
  assert.equal(pulse.verifyQueue[0].enteredQueueAt, "2026-12-08T12:00:00Z");
  assert.equal(pulse.breakEven.grossProfit, 2000 + 1500);
  assert.equal(pulse.lastBusinessDay.date, "2026-12-07");
  assert.equal(pulse.lastBusinessDay.sales, 3200);
  assert.equal(pulse.lastBusinessDay.grossProfit, 1500);
  assert.equal(pulse.lastBusinessDay.versusTarget, 200);
  assert.equal(pulse.lastBusinessDay.met, true);
  assert.equal(pulse.shopGpPerHour.weekToDate.value, 150);
  assert.equal(pulse.shopGpPerHour.monthToDate.value, 3500 / 18);
  assert.doesNotMatch(JSON.stringify(pulse), /SECRET-NOTE|tekmetric|audit-customer|Done/);

  const monthStart = await loadBotPulse(d1, "2026-12-01", "2026-12-01");
  const first = buildBotPulse({ today: "2026-12-01", week: { start: "2026-11-25", end: "2026-12-01" }, ...monthStart });
  assert.equal(first.lastBusinessDay.date, "2026-11-30");
  assert.equal(first.lastBusinessDay.sales, 2800);
  assert.equal(first.lastBusinessDay.grossProfit, 900);
});

test("snapshot selection stays newest-period-first and the pulse route only reads", () => {
  const weekly = selectStoredSnapshot([
    { start_date: "2026-12-08", end_date: "2026-12-08", total_sales: 10, gross_profit: 4, labor_sales: 1, technicians_json: JSON.stringify({ period: "daily", hoursSold: 2, technicians: [] }), captured_at: "2026-12-08T22:00:00Z" },
    { start_date: "2026-12-02", end_date: "2026-12-08", total_sales: 90, gross_profit: 40, labor_sales: 1, technicians_json: JSON.stringify([{ name: "Beau", billedHours: 1, laborSales: 1 }]), captured_at: "2026-12-08T21:00:00Z" },
    { start_date: "2026-11-25", end_date: "2026-12-01", total_sales: 70, gross_profit: 30, labor_sales: 1, technicians_json: JSON.stringify({ period: "weekly", hoursSold: 9, technicians: [] }), captured_at: "2026-12-01T21:00:00Z" },
  ], "weekly");
  assert.equal(weekly.startDate, "2026-12-02");
  assert.equal(weekly.hoursSold, 0);
  assert.equal(weekly.period, "weekly");

  const route = src("../app/api/tech-board/bot/pulse/route.ts");
  const loader = src("../app/lib/bot-pulse.ts");
  assert.match(route, /export async function GET/);
  assert.doesNotMatch(route, /export async function POST|export async function PATCH|export async function PUT|export async function DELETE/);
  assert.match(route, /botAuth\(/);
  assert.match(route, /env\.TECH_BOARD_BOT_KEY/);
  assert.match(route, /loadBotPulse/);
  assert.match(route, /buildBotPulse/);
  assert.doesNotMatch(route, /requireApiUser|ensureSchema|fetch\(|tekmetric|INSERT|UPDATE|DELETE/i);
  assert.doesNotMatch(loader, /fetch\(|tekmetric|INSERT|UPDATE|DELETE|ensureSchema/i);
  assert.match(loader, /selectVerifyQueue/);
  assert.match(loader, /buildWeeklyRollup/);
  assert.match(loader, /MONTH_DAILY_SNAPSHOT_SQL/);
  assert.match(src("../app/api/verifications/route.ts"), /loadVerificationRecords/);
  assert.doesNotMatch(readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8"), /TECH_BOARD_BOT_KEY\s*=/);
});
