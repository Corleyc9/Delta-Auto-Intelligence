// v1.6.45: GP/hr bands and the weekly roll-up. v1.6.46 moves the bands to a $150 minimum and a $190 goal.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { GP_PER_HOUR_GOAL, GP_PER_HOUR_MINIMUM, gpPerHourBand } from "../app/lib/goals.ts";
import { applyGpPerHourJudgment, replaceGpPerHourCause } from "../app/lib/gp-hour.ts";
import { MONTH_DAILY_SNAPSHOT_SQL, collapseDailyRows } from "../app/lib/daily-sales.ts";
import { buildWeeklyRollup } from "../app/lib/weekly-rollup.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("build is v1.6.45 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[5-9]|[5-9]\d)$/);
});

test("GP/hr bands use the shared shop targets", () => {
  assert.equal(GP_PER_HOUR_MINIMUM, 150);
  assert.equal(GP_PER_HOUR_GOAL, 190);
  assert.equal(gpPerHourBand(149.99), "low");
  assert.equal(gpPerHourBand(150), "caution");
  assert.equal(gpPerHourBand(189.99), "caution");
  assert.equal(gpPerHourBand(190), "good");
  assert.equal(gpPerHourBand(0), "unavailable");
  assert.equal(gpPerHourBand(null), "unavailable");
  assert.equal(gpPerHourBand(-12), "low");
  assert.equal(gpPerHourBand(0, { zeroIsMissing: false }), "low");
  const goals = src("../app/lib/goals.ts");
  assert.doesNotMatch(goals, /WIP_GP_PER_HOUR_MINIMUM = 170/);
  const reader = src("../reader/reader.py");
  assert.match(reader, /append_gp_per_hour_finding/);
  assert.match(reader, /shop_targets/);
  assert.doesNotMatch(reader, /gp_per_hour < 170/);
  assert.doesNotMatch(reader, /< 170/);
  assert.match(reader, /estimates/);
});

test("stored $170 warnings are re-judged before the estimate is sent", () => {
  const low = applyGpPerHourJudgment({
    grossProfitPerHour: 120,
    status: "review",
    findings: [{
      code: "low-gp-per-hour",
      severity: "warning",
      title: "GP per hour is $120.00",
      detail: "Below the $170 target.",
      estimatedImpact: 0,
    }],
  });
  assert.equal(low.findings.filter((finding) => finding.code === "low-gp-per-hour").length, 1);
  assert.equal(low.findings[0].severity, "critical");
  assert.match(low.findings[0].detail, /\$150/);

  const caution = applyGpPerHourJudgment({
    grossProfitPerHour: 160,
    status: "review",
    findings: [{
      code: "low-gp-per-hour",
      severity: "warning",
      title: "old",
      detail: "Below the $170 target.",
      estimatedImpact: 0,
    }],
  });
  assert.equal(caution.findings[0].code, "gp-per-hour-caution");
  assert.equal(caution.findings[0].severity, "warning");

  const good = applyGpPerHourJudgment({
    grossProfitPerHour: 190,
    status: "review",
    findings: [{
      code: "low-gp-per-hour",
      severity: "warning",
      title: "old",
      detail: "Below the $170 target.",
      estimatedImpact: 0,
    }],
  });
  assert.equal(good.findings.length, 0);
  assert.equal(good.status, "clear");

  assert.deepEqual(
    replaceGpPerHourCause(["Low overall margin", "Low GP per billed hour"], 160, 3),
    ["Low overall margin", "GP per hour below goal"],
  );
  assert.deepEqual(replaceGpPerHourCause(["Low GP per billed hour"], 190, 3), []);
});

test("weekly roll-up uses stored rows and does not split shared tech GP", () => {
  const model = buildWeeklyRollup({
    weekStart: "2026-12-02",
    weekEnd: "2026-12-08",
    shopSales: 18000,
    shopGrossProfit: 9000,
    shopHoursSold: 60,
    technicians: [
      { name: "Beau Corley", billedHours: 32 },
      { name: "Stacy Williams", billedHours: 28 },
    ],
    goalMiss: {
      startDate: "2026-12-02",
      endDate: "2026-12-08",
      tickets: [
        { serviceWriter: "Kody", technicians: ["Beau Corley"], grossProfit: 700, hoursSold: 4 },
        { serviceWriter: "Kody", technicians: ["Beau Corley", "Stacy Williams"], grossProfit: 900, hoursSold: 6 },
        { serviceWriter: "Ava", technicians: [], grossProfit: 400, hoursSold: 2 },
        { serviceWriter: "Ava", technicians: [], grossProfit: 100, hoursSold: 0 },
      ],
    },
    dailyDays: [
      { date: "2026-12-08", sales: 2500, grossProfit: 1200 },
      { date: "2026-12-08", sales: 99999, grossProfit: 1 },
    ],
    today: "2026-12-08",
  });

  assert.equal(model.shop.gpPerHour, 150);
  assert.equal(model.shop.band, "caution");
  assert.equal(model.writers.people.find((person) => person.name === "Kody").gpPerHour, 1600 / 10);
  assert.equal(model.writers.people.find((person) => person.name === "Ava").hours, 2);
  assert.equal(model.writers.incompleteTickets, 1);
  const beau = model.techs.people.find((person) => person.name === "Beau Corley");
  assert.equal(beau.hours, 32);
  assert.equal(beau.gpPerHour, 700 / 4);
  assert.equal(beau.tickets, 1);
  const stacy = model.techs.people.find((person) => person.name === "Stacy Williams");
  assert.equal(stacy.hours, 28);
  assert.equal(stacy.gpPerHour, null);
  assert.equal(model.techs.sharedTickets, 1);
  assert.equal(model.techs.unnamedTickets, 1);
  assert.equal(model.daily.days.length, 1);
  assert.equal(model.daily.days[0].sales, 2500);
  assert.equal(model.daily.days[0].met, false);
  assert.equal(model.breakEven.markerDay, 13);
  assert.equal(model.breakEven.calendarDay, 8);
  assert.equal(model.breakEven.paceDay, 8);
  assert.equal(model.breakEven.pace, 66000 * 8 / 13);
  assert.equal(model.breakEven.paceStatus, "behind");
  assert.equal(model.breakEven.storedGrossProfit, 1200);
  assert.ok(model.breakEven.missingDays > 0);
  assert.equal(model.breakEven.confirmed, false);
  assert.match(model.techs.note, /not split/);
});

test("daily history keeps the latest snapshot per day and skips weekly ranges", () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE shop_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    total_sales REAL NOT NULL,
    gross_profit REAL NOT NULL,
    labor_sales REAL NOT NULL,
    technicians_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`);
  const insert = sqlite.prepare(`INSERT INTO shop_snapshots
    (start_date, end_date, total_sales, gross_profit, labor_sales, technicians_json, captured_at)
    VALUES (?, ?, ?, ?, 0, '{}', ?)`);
  insert.run("2026-12-01", "2026-12-01", 1000, 400, "2026-12-01T12:00:00Z");
  insert.run("2026-12-01", "2026-12-01", 3200, 1500, "2026-12-01T22:00:00Z");
  insert.run("2026-12-02", "2026-12-08", 50000, 20000, "2026-12-08T22:00:00Z");
  insert.run("2026-12-08", "2026-12-08", 2800, 1100, "2026-12-08T18:00:00Z");
  const rows = sqlite.prepare(MONTH_DAILY_SNAPSHOT_SQL).all("2026-12-01", "2026-12-08");
  const days = collapseDailyRows(rows);
  assert.deepEqual(days, [
    { date: "2026-12-01", sales: 3200, grossProfit: 1500 },
    { date: "2026-12-08", sales: 2800, grossProfit: 1100 },
  ]);
});

test("Verify queue and Weekly screen render the bands", () => {
  const verify = src("../app/components/views/VerifyQueueView.tsx");
  const weekly = src("../app/components/views/WeeklyRollupView.tsx");
  const auditor = src("../app/components/views/TicketAuditorView.tsx");
  assert.match(verify, /GpBand/);
  assert.match(verify, /Flag this before Verified \/ Send Estimate/);
  assert.match(weekly, /Break-even/);
  assert.match(weekly, /Unavailable/);
  assert.doesNotMatch(auditor, /\$170/);
  assert.match(src("../app/components/layout/SideRail.tsx"), /\["Weekly", "Weekly", "shop"\]/);
});
