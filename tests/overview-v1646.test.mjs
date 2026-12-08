// v1.6.46: Overview keeps four glance cards. The old board stays under More stats.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { buildWeeklyRollup } from "../app/lib/weekly-rollup.ts";
import {
  breakEvenGlance,
  lowGpBeforeSend,
  salesPaceGlance,
  shopGpGlance,
} from "../app/lib/overview-glance.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("build is v1.6.46 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[6-9]|[5-9]\d)$/);
});

test("verify low-GP count uses the $150 floor", () => {
  const count = lowGpBeforeSend(
    [
      { roNumber: "1" },
      { roNumber: "2" },
      { roNumber: "3" },
      { roNumber: "4" },
      { roNumber: "5" },
      { roNumber: "6" },
    ],
    [
      { roNumber: "1", grossProfitPerHour: 118 },
      { roNumber: "2", grossProfitPerHour: 132 },
      { roNumber: "3", grossProfitPerHour: 161 },
      { roNumber: "4", grossProfitPerHour: 188 },
      { roNumber: "5", grossProfitPerHour: 149.99 },
      { roNumber: "6", grossProfitPerHour: 150 },
    ],
  );
  assert.equal(count, 3);
  assert.equal(lowGpBeforeSend([{ roNumber: "9" }], []), 0);
});

test("break-even stays quiet before day 13 and speaks up after it", () => {
  const early = buildWeeklyRollup({
    weekStart: "2026-12-02",
    weekEnd: "2026-12-08",
    shopSales: 34500,
    shopGrossProfit: 18699,
    shopHoursSold: 112,
    technicians: [],
    goalMiss: null,
    dailyDays: [
      { date: "2026-12-01", sales: 9800, grossProfit: 5200 },
      { date: "2026-12-02", sales: 11200, grossProfit: 6100 },
      { date: "2026-12-03", sales: 9100, grossProfit: 4800 },
      { date: "2026-12-04", sales: 13400, grossProfit: 7300 },
      { date: "2026-12-07", sales: 10400, grossProfit: 5600 },
    ],
    todaySnapshot: { date: "2026-12-08", sales: 2150, grossProfit: 2200 },
    today: "2026-12-08",
  });
  const glance = breakEvenGlance(early.breakEven);
  assert.equal(glance.amount, 31200);
  assert.equal(glance.overhead, 66000);
  assert.equal(glance.markerDay, 13);
  assert.equal(glance.calendarDay, 8);
  assert.equal(glance.attention, false);
  assert.match(glance.dayNote, /Marker is day 13/);
  assert.match(glance.missingNote, /not estimated/);

  const late = breakEvenGlance({
    ...early.breakEven,
    calendarDay: 14,
    storedCoversOverhead: false,
    confirmed: false,
  });
  assert.equal(late.attention, true);
  assert.match(late.statusNote, /Past the marker/);

  const covered = breakEvenGlance({
    ...early.breakEven,
    calendarDay: 14,
    storedGrossProfit: 66000,
    storedCoversOverhead: true,
    confirmed: true,
    missingDays: 0,
  });
  assert.equal(covered.attention, false);
});

test("sales pace follows today or the week, and only colors a miss", () => {
  const todayShort = salesPaceGlance({
    range: "Today",
    todaySales: 2150,
    weekSales: 34500,
    projectedWeekly: null,
    elapsedBusinessDays: 5,
  });
  assert.equal(todayShort.label, "Today's sales");
  assert.equal(todayShort.amount, 2150);
  assert.equal(todayShort.target, 3000);
  assert.equal(todayShort.attention, true);
  assert.match(todayShort.note, /\$850 under \$3,000/);

  const todayMet = salesPaceGlance({
    range: "Today",
    todaySales: 3000,
    weekSales: null,
    projectedWeekly: null,
    elapsedBusinessDays: 1,
  });
  assert.equal(todayMet.attention, false);

  const missingToday = salesPaceGlance({
    range: "Today",
    todaySales: null,
    weekSales: 34500,
    projectedWeekly: 40000,
    elapsedBusinessDays: 2,
  });
  assert.equal(missingToday.amount, null);
  assert.equal(missingToday.attention, false);

  const midweek = salesPaceGlance({
    range: "This week",
    todaySales: 8000,
    weekSales: 8000,
    projectedWeekly: 40000,
    elapsedBusinessDays: 1,
  });
  assert.equal(midweek.label, "Week sales pace");
  assert.equal(midweek.amount, 40000);
  assert.equal(midweek.attention, true);
  assert.match(midweek.note, /\$8,000 sold so far/);
  assert.match(midweek.note, /\$20,000 under \$60,000/);

  const closed = salesPaceGlance({
    range: "This week",
    todaySales: 2150,
    weekSales: 34500,
    projectedWeekly: 34500,
    elapsedBusinessDays: 5,
  });
  assert.equal(closed.label, "Week sales");
  assert.equal(closed.amount, 34500);
  assert.match(closed.note, /\$25,500 under \$60,000/);
  assert.doesNotMatch(closed.note, /Projected/);

  const lastWeekMissing = salesPaceGlance({
    range: "Last week",
    todaySales: 2150,
    weekSales: null,
    projectedWeekly: 34500,
    elapsedBusinessDays: 5,
  });
  assert.equal(lastWeekMissing.amount, null);
  assert.match(lastWeekMissing.note, /Last week's/);
});

test("shop GP/hr uses $150 and $190 and stays plain at the goal", () => {
  const caution = shopGpGlance(18699 / 112);
  assert.equal(caution.amountLabel, "$166.96");
  assert.equal(caution.attention, true);
  assert.equal(caution.urgent, false);
  assert.match(caution.note, /\$190/);

  const low = shopGpGlance(120);
  assert.equal(low.urgent, true);
  assert.match(low.note, /\$150/);

  const good = shopGpGlance(190);
  assert.equal(good.attention, false);
  assert.equal(good.urgent, false);
  assert.match(good.note, /At the \$190 goal/);

  const missing = shopGpGlance(null);
  assert.equal(missing.amountLabel, "—");
  assert.equal(missing.attention, false);
});

test("Overview shows four glance cards and keeps the old board under More stats", () => {
  const view = src("../app/components/views/OverviewView.tsx");
  assert.equal(view.match(/className=\{`glance-card/g).length, 1);
  assert.equal(view.match(/className="glance-card"/g).length, 3);
  assert.match(view, /Waiting on Verified \/ Send Estimate/);
  assert.match(view, /Shop GP\/hr/);
  assert.match(view, /Break-even/);
  assert.match(view, /setNav\("Weekly"\)/);
  assert.match(view, /What We Need to Reach Goal/);
  assert.match(view, /Technician Billed Hours/);
  assert.match(view, /Sales Trend/);
  assert.match(view, /Less AR/);
  assert.match(view, /Live Tekmetric Events/);
  assert.match(view, /Ask Delta AI/);
  assert.doesNotMatch(view, /action-ok/);
  assert.doesNotMatch(view, /fetch\(/);
  const css = src("../app/globals.css");
  assert.match(css, /\.glance-board/);
  assert.match(css, /max-width: 760px/);
});
