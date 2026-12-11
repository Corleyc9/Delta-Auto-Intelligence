import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { defaultHolidays, defaultSettings } from "../app/payroll/defaults.ts";
import {
  calculateWeek,
  classifyCall,
  earnedTier,
  mergeInvoiceFees,
  money,
  needsInvoiceDetail,
  parseClock,
  payTowCall,
  ptoRateFrom,
  replaceTowBatch,
  sheetMissingChecks,
  tenureShare,
  writerTenure,
  writeAllowed,
  weekStartsForYear,
} from "../app/payroll/engine.ts";
import { payrollNoStore } from "../app/payroll/no-store.ts";
import { PIN_HASH_ITERATIONS, PIN_HASH_ITERATION_CAP, authorizeBotKey, hashBotKey, hashPin, pinAttempt, payrollSessionValid, payrollSessionCookie, payrollSessionRequest, pinSaveError, pinScreenForStatus, pinStatusTimeout, randomBotKey, verifyPin, verifyStoredPin } from "../app/payroll/pin.ts";
import { rowsFromXlsx } from "../app/payroll/xlsx.ts";
import { callAnalysisCalls, parseCsv, towbookCalls } from "../app/payroll/towbook.ts";
import { reconcileTows } from "../app/payroll/reconcile.ts";
import { earnedRatesBefore, overpaymentReport, towBacktest } from "../app/payroll/report.ts";
import { mergeSettings } from "../app/payroll/store.ts";
import { emptyWeekState } from "../app/payroll/types.ts";

const history = JSON.parse(readFileSync(new URL("../app/payroll/sheet-history.json", import.meta.url), "utf8"));
const settings = defaultSettings();

function techInput(hours) {
  return {
    settings,
    week: emptyWeekState(),
    hours: {
      stacy: { hours: hours.stacy, source: "manual" },
      andrew: { hours: hours.andrew, source: "manual" },
      cook: { hours: hours.cook, source: "manual" },
    },
    priorRates: { stacy: [], andrew: [], cook: [] },
    writerSales: {
      kody: { amount: 14071.19, source: "manual" },
      andrea: { amount: 27450.3, source: "manual" },
    },
    tows: [],
    today: "2026-12-10",
  };
}

test("worked examples from the pay sheet", () => {
  const payroll = calculateWeek({
    ...techInput({ stacy: 52.69, andrew: 56.2, cook: 48.8 }),
    week: {
      ...emptyWeekState(),
      manager: { profitSales: 20832.98, partsOther: 0, sublet: 525.12, rateOverride: null },
    },
    tows: [
      ...direct("josh", "2026-12-04", [337.89, 180.74, 180.35, 102.86, 268.04, 102.14]),
      addon("josh", "2026-12-04", "weekday", 150),
    ],
  });
  const byId = Object.fromEntries(payroll.techs.map((tech) => [tech.id, tech]));
  assert.equal(byId.stacy.bonus, 1058.43);
  assert.equal(byId.stacy.production, 2858.43);
  assert.equal(byId.stacy.rate, 54.25);
  assert.equal(byId.andrew.bonus, 1408.21);
  assert.equal(byId.andrew.rate, 44.63);
  assert.equal(byId.cook.bonus, 353.8);
  assert.equal(byId.cook.base, 1512.8);
  assert.equal(payroll.writers.pool, 1441.72);
  assert.equal(payroll.writers.people.find((person) => person.id === "kody").splitPercent, 70);
  assert.equal(payroll.writers.people.find((person) => person.id === "kody").share, 1009.2);
  assert.equal(payroll.writers.people.find((person) => person.id === "andrea").splitPercent, 0);
  assert.equal(payroll.writers.people.find((person) => person.id === "andrea").share, 0);
  assert.equal(payroll.writers.undistributed, 432.52);
  assert.equal(payroll.manager.profit, 20307.86);
  assert.equal(payroll.manager.pay, 203.08);
  assert.equal(payroll.drivers.find((driver) => driver.id === "josh").pay, 1322.02);
});

test("guaranteed base never pays a negative bonus", () => {
  const payroll = calculateWeek(techInput({ stacy: 10, andrew: 21.86, cook: 18.44 }));
  const andrew = payroll.techs.find((tech) => tech.id === "andrew");
  assert.equal(andrew.guaranteedBase, true);
  assert.equal(andrew.bonus, 0);
  assert.equal(andrew.totalPay, 1100);
  const cook = payroll.techs.find((tech) => tech.id === "cook");
  assert.equal(cook.guaranteedBase, false);
  assert.ok(cook.bonus <= 0);
});

test("tier comes from billed hours, and a higher override is flagged", () => {
  const beau = settings.technicians.find((tech) => tech.id === "beau");
  assert.deepEqual(earnedTier(beau, 31.8), { hours: 30, rate: 28.5 });
  const week = emptyWeekState();
  week.adjustments = [{ id: "t1", employeeId: "beau", kind: "tier_override", amount: 0, hours: 0, tierHours: 32, reason: "sheet bump" }];
  const payroll = calculateWeek({
    settings,
    week,
    hours: { beau: { hours: 31.8, source: "manual" } },
    priorRates: {},
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  });
  const line = payroll.techs.find((tech) => tech.id === "beau");
  assert.equal(line.paidAboveEarned, true);
  assert.equal(line.aboveEarnedDollars, 15.9);
  assert.equal(line.bonus, 194.2);
  assert.ok(line.checks.some((check) => check.code === "above_earned"));
});

test("PTO uses the 6-month average rate and not the tier", () => {
  const rates = Array.from({ length: 25 }, () => 50);
  rates.push(1398.29 - 50 * 25);
  const average = ptoRateFrom(rates, 26);
  assert.equal(money(average.rate), money(1398.29 / 26));
  assert.equal(average.complete, true);
  const week = emptyWeekState();
  week.adjustments = [{ id: "p", employeeId: "stacy", kind: "pto", amount: 0, hours: 10, tierHours: null, reason: "holiday" }];
  const payroll = calculateWeek({
    settings,
    week,
    hours: { stacy: { hours: 40, source: "manual" } },
    priorRates: { stacy: rates },
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  });
  const stacy = payroll.techs.find((tech) => tech.id === "stacy");
  assert.equal(stacy.rate, 48.25);
  assert.equal(stacy.ptoPay, money(10 * (1398.29 / 26)));
  assert.notEqual(stacy.ptoRate, 55.25);
});

test("on-call classification, holiday default, and commission base", () => {
  const hours = settings.businessHours;
  const holidays = defaultHolidays();
  assert.equal(settings.holidayCountsAsOnCall, true);
  assert.ok(holidays.some((holiday) => holiday.date === "2026-12-25" && holiday.name === "Christmas"));
  assert.ok(holidays.some((holiday) => holiday.date === "2026-12-24" && holiday.name === "Christmas Eve"));
  assert.ok(holidays.some((holiday) => holiday.date === "2026-01-01" && holiday.name === "New Year's Day"));
  assert.ok(holidays.some((holiday) => holiday.date === "2026-07-04" && holiday.name === "Independence Day"));
  assert.ok(holidays.some((holiday) => holiday.date === "2026-05-25" && holiday.name === "Memorial Day"));
  assert.ok(holidays.some((holiday) => holiday.date === "2026-09-07" && holiday.name === "Labor Day"));
  assert.ok(holidays.some((holiday) => holiday.date === "2026-11-26" && holiday.name === "Thanksgiving"));
  assert.ok(holidays.some((holiday) => holiday.date === "2025-11-27" && holiday.name === "Thanksgiving"));
  assert.ok(holidays.some((holiday) => holiday.date === "2027-11-25" && holiday.name === "Thanksgiving"));
  assert.equal(classifyCall({ date: "2026-12-04", minute: parseClock("17:00"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true }).onCall, false);
  assert.equal(classifyCall({ date: "2026-12-04", minute: parseClock("17:01"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true }).onCall, true);
  assert.equal(classifyCall({ date: "2026-12-07", minute: parseClock("07:59"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true }).onCall, true);
  assert.equal(classifyCall({ date: "2026-12-07", minute: parseClock("08:00"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true }).onCall, false);
  assert.equal(classifyCall({ date: "2026-12-05", minute: parseClock("10:00"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true }).onCall, true);
  assert.equal(classifyCall({ date: "2026-07-03", minute: parseClock("10:00"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true }).reason, "Shop holiday counts as on-call all day");
  const thanksgiving = classifyCall({ date: "2026-11-26", minute: parseClock("16:39"), hoursClass: "auto", businessHours: hours, holidays, holidayCountsAsOnCall: true });
  assert.equal(thanksgiving.onCall, true);
  assert.equal(thanksgiving.reason, "Shop holiday counts as on-call all day");
  const zoeCall = payTowCall(call({
    driverId: "zoe", entryDate: "2026-11-26", minute: parseClock("16:39"), ticketTotal: 100, description: "Thanksgiving",
  }), settings.drivers.find((driver) => driver.id === "zoe"), settings);
  assert.equal(zoeCall.onCall, true);
  assert.equal(zoeCall.commission, 30);

  const josh = settings.drivers.find((driver) => driver.id === "josh");
  const night = payTowCall(call({
    entryDate: "2026-12-04", minute: parseClock("19:30"), ticketTotal: 250,
    excluded: { storage: 20, fuel: 10, tax: 5, admin: 5 },
  }), josh, settings);
  assert.equal(night.base, 210);
  assert.equal(night.commission, 56.7);
  assert.equal(night.onCall, true);

  const day = payTowCall(call({ entryDate: "2026-12-07", minute: parseClock("10:00"), ticketTotal: 250, excluded: {} }), josh, settings);
  assert.equal(day.commission, 0);
  assert.ok(day.checks.some((check) => check.code === "business_hours"));

  const lines = payTowCall(call({
    entryDate: "2026-12-05", minute: parseClock("11:00"), ticketTotal: null,
    lines: [{ category: "tow", amount: 200 }, { category: "storage", amount: 40 }],
  }), josh, settings);
  assert.equal(lines.base, 200);
  assert.equal(lines.commission, 54);

  const quiet = payTowCall({ ...call({}), kind: "no_call_night", entryDate: "2026-12-05", minute: null, addonAmount: 0 }, josh, settings);
  assert.equal(quiet.pay, 50);
});

test("history overpayment uses the earned tier and tow entries are already commissions", () => {
  const report = overpaymentReport(history.techs);
  const beau = report.find((person) => person.sheet === "B Corley");
  const week = beau.weeks.find((row) => row.week === "2026-12-10");
  assert.equal(week.dollars, 15.9);
  assert.ok(beau.total > week.dollars);
  const backtest = towBacktest(history.tows);
  const josh = backtest.drivers.find((driver) => driver.driver === "JOSH");
  const zoe = backtest.drivers.find((driver) => driver.driver === "ZOE");
  assert.ok(josh.hitRate < 0.25);
  assert.ok(zoe.hitRate < 0.25);
  assert.match(backtest.conclusion, /commission entered directly/);
  assert.match(backtest.exclusionNote, /cannot be replayed/);
  assert.ok(backtest.textCells.some((line) => line.includes("L")));
});

test("sheet due day warns only once the due date has arrived", () => {
  const present = new Set(["josh"]);
  const early = sheetMissingChecks({ settings, weekStart: "2026-12-16", today: "2026-12-10", driversWithEntries: present });
  assert.equal(early.length, 0);
  const due = sheetMissingChecks({ settings, weekStart: "2026-12-09", today: "2026-12-10", driversWithEntries: present });
  assert.equal(due.length, 1);
  assert.equal(due[0].employee, "Zoe");
});

test("locked weeks and tow batches", () => {
  assert.match(writeAllowed({ locked: true, finalized: false }, false), /locked/);
  assert.equal(writeAllowed({ locked: true, finalized: true }, true), null);
  const first = [call({ id: "a", batchId: "sheet-1", description: "one", commissionOverride: 10 })];
  const second = replaceTowBatch(first, "sheet-1", "josh", [call({ id: "b", batchId: "sheet-1", description: "two", commissionOverride: 12 })]);
  assert.equal(second.length, 1);
  assert.equal(second[0].description, "two");
});

test("Towbook rows become on-call commission calls and reconcile against the sheet", () => {
  const csv = [
    "Call #,Driver,Dispatch Date,Dispatch Time,Reason,Invoice Total,Tax,Rate Item,Price,Quantity",
    "9001,Josh,12/04/2026,7:30 PM,Smith,250.00,10.00,Tow,200.00,1",
    "9001,Josh,12/04/2026,7:30 PM,Smith,250.00,10.00,Storage,40.00,1",
    "9002,Zoe,12/05/2026,10:00 AM,Jones,180.00,0,Hook,180.00,1",
  ].join("\n");
  const imported = towbookCalls(parseCsv(csv), settings, (date) => date);
  assert.equal(imported.calls.length, 2);
  const josh = imported.calls.find((call) => call.driverId === "josh");
  assert.equal(josh.externalId, "9001");
  assert.equal(josh.minute, 19 * 60 + 30);
  assert.equal(josh.excluded.storage, 40);
  assert.equal(josh.excluded.tax, 10);
  assert.equal(josh.lines[0].category, "tow");
  const sheet = call({ id: "sheet", source: "sheet", entryDate: "2026-12-04", ticketTotal: 250, description: "Smith", externalId: "9001" });
  const quiet = call({ id: "quiet", kind: "no_call_night", source: "sheet", entryDate: "2026-12-04", minute: null, driverId: "josh" });
  const flags = reconcileTows([sheet, quiet, ...imported.calls], settings.drivers);
  assert.equal(flags.filter((flag) => flag.code === "sheet_only").length, 0);
  assert.ok(flags.some((flag) => flag.code === "towbook_only" && flag.driverName === "Zoe"));
  assert.ok(flags.some((flag) => flag.code === "no_call_with_calls"));
});

test("manager chart is 0% under $20,000 and 3% from $40,000 up", () => {
  function pay(profit) {
    return calculateWeek({
      settings,
      week: { ...emptyWeekState(), manager: { profitSales: profit, partsOther: 0, sublet: 0, rateOverride: null } },
      hours: {}, priorRates: {}, writerSales: {}, tows: [], today: "2026-12-10",
    }).manager;
  }
  assert.equal(pay(0).bracketRate, 0);
  assert.equal(pay(17999.99).pay, 0);
  assert.equal(pay(19994.66).bracketRate, 0);
  assert.equal(pay(19994.66).pay, 0);
  assert.equal(pay(19994.66).checks.some((check) => check.code === "chart_gap"), false);
  assert.equal(pay(20000).bracketRate, 0.01);
  assert.equal(pay(24999.99).bracketRate, 0.01);
  assert.equal(pay(25000).bracketRate, 0.015);
  assert.equal(pay(30000).bracketRate, 0.02);
  assert.equal(pay(35000).bracketRate, 0.025);
  assert.equal(pay(40000).bracketRate, 0.03);
  assert.equal(pay(44999.99).bracketRate, 0.03);
  const september = pay(49226.75);
  assert.equal(september.bracketRate, 0.03);
  assert.equal(september.pay, money(49226.75 * 0.03));
  assert.equal(september.checks.some((check) => /confirm with Devin/i.test(check.message)), false);
  const replaced = mergeSettings({
    manager: {
      name: "Service manager",
      subtractPartsCost: false,
      brackets: [
        { min: 0, max: 17999.99, rate: 0 },
        { min: 18000, max: 24999.99, rate: 0.01 },
        { min: 25000, max: 29999.99, rate: 0.015 },
        { min: 30000, max: 34999.99, rate: 0.02 },
        { min: 35000, max: 39999.99, rate: 0.025 },
        { min: 40000, max: 44999.99, rate: 0.03 },
        { min: 45000, max: null, rate: 0.02 },
      ],
    },
  });
  assert.equal(replaced.manager.brackets.find((item) => item.min === 0).max, 19999.99);
  assert.equal(replaced.manager.brackets.at(-1).min, 40000);
  assert.equal(replaced.manager.brackets.at(-1).max, null);
  assert.equal(replaced.manager.brackets.at(-1).rate, 0.03);
});

test("QuickBooks billed-hours line is tier total minus the base hourly rate", () => {
  const plan = {
    ...settings.technicians[0],
    id: "sample",
    name: "Sample",
    active: true,
    payStyle: "ladder",
    tiers: [{ hours: 40, rate: 28.75 }],
    baseKind: "none",
    baseAmount: 0,
    baseRate: 0,
    qbBaseStyle: "hourly",
    baseHourlyRate: 24,
    qbWeeklyBase: 0,
    guaranteedBase: false,
  };
  const payroll = calculateWeek({
    settings: { ...settings, technicians: [plan] },
    week: emptyWeekState(),
    hours: { sample: { hours: 45, source: "manual" } },
    priorRates: { sample: [55, 55, 55] },
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  });
  const tech = payroll.techs[0];
  assert.equal(tech.production, 1293.75);
  assert.equal(tech.qbBasePay, 1080);
  assert.equal(tech.qbBilledHoursLine, 213.75);
  assert.equal(tech.rate, 28.75);
  const week = calculateWeek(techInput({ stacy: 10, andrew: 56.2, cook: 40 })).techs;
  const stacyLine = week.find((person) => person.id === "stacy");
  const andrewLine = week.find((person) => person.id === "andrew");
  const cookLine = week.find((person) => person.id === "cook");
  assert.equal(stacyLine.qbBaseStyle, "weekly");
  assert.equal(stacyLine.qbBasePay, 1800);
  assert.equal(stacyLine.production, 450);
  assert.equal(stacyLine.qbBilledHoursLine, 0);
  assert.equal(andrewLine.qbBaseStyle, "weekly");
  assert.equal(andrewLine.qbBasePay, 1100);
  assert.equal(andrewLine.qbBilledHoursLine, money(andrewLine.production - 1100));
  assert.ok(andrewLine.qbBilledHoursLine > 0);
  assert.equal(cookLine.qbBasePay, 806);
  assert.equal(cookLine.qbBilledHoursLine, money(cookLine.production - 806));
  assert.equal(cookLine.checks.some((check) => check.message.includes("QB base rate not set")), false);
  const short = calculateWeek({
    ...techInput({ stacy: 40, andrew: 40, cook: 20 }),
    hours: {
      stacy: { hours: 40, source: "manual" },
      andrew: { hours: 40, source: "manual" },
      cook: { hours: 20, source: "manual" },
      beau: { hours: 20, source: "manual" },
      mario: { hours: 10, source: "manual" },
      corley: { hours: 0, source: "manual" },
    },
  }).techs;
  const cookShort = short.find((person) => person.id === "cook");
  const beauShort = short.find((person) => person.id === "beau");
  const mario = short.find((person) => person.id === "mario");
  const corley = short.find((person) => person.id === "corley");
  assert.equal(cookShort.production, 620);
  assert.equal(cookShort.totalPay, 620);
  assert.equal(cookShort.qbBilledHoursLine, -186);
  assert.ok(cookShort.checks.some((check) => check.code === "qb_line"));
  assert.equal(beauShort.production, 560);
  assert.equal(beauShort.totalPay, 560);
  assert.equal(beauShort.qbBasePay, 728);
  assert.equal(beauShort.qbBilledHoursLine, -168);
  assert.ok(beauShort.checks.some((check) => check.code === "qb_line"));
  assert.equal(beauShort.checks.some((check) => check.code === "negative_pay"), false);
  assert.equal(mario.salaryPay, 650);
  assert.equal(mario.production, 200);
  assert.equal(mario.qbBilledHoursLine, 200);
  assert.equal(mario.totalPay, 850);
  assert.equal(corley.name, "Devin Corley");
  assert.equal(settings.technicians.find((person) => person.id === "corley").qbName, "Christopher Corley #2");
  assert.equal(settings.technicians.find((person) => person.id === "corley").active, true);
  assert.equal(corley.salaryPay, 1600);
  assert.equal(corley.qbBilledHoursLine, 300);
  assert.equal(corley.nonWage, 505);
  assert.equal(corley.totalPay, 2405);
  assert.equal(corley.cashPay, 500);
  assert.equal(corley.checkPay, 2405);
  assert.equal(corley.cashMode, "addition");
  assert.equal(corley.qbBasePay, 1600);
  const busyCorley = calculateWeek({
    ...techInput({ stacy: 40, andrew: 40, cook: 40 }),
    hours: { corley: { hours: 40, source: "manual" } },
  }).techs.find((person) => person.id === "corley");
  assert.equal(busyCorley.totalPay, 2405);
  assert.equal(short.some((person) => person.checks.some((check) => check.message.includes("QB base rate not set"))), false);
  const deducted = calculateWeek({
    settings,
    week: { ...emptyWeekState(), adjustments: [{ id: "adv", employeeId: "beau", kind: "cash_advance", amount: 600, hours: 0, tierHours: null, reason: "advance" }] },
    hours: { beau: { hours: 20, source: "manual" } },
    priorRates: {},
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  }).techs.find((person) => person.id === "beau");
  assert.ok(deducted.totalPay < 0);
  assert.ok(deducted.checks.some((check) => check.code === "negative_pay"));
});

test("PTO without history uses the plan rate, and a fixed week adds none", () => {
  const week = emptyWeekState();
  week.adjustments = [
    { id: "mario-pto", employeeId: "mario", kind: "pto", amount: 0, hours: 8, tierHours: null, reason: "pto" },
    { id: "corley-pto", employeeId: "corley", kind: "pto", amount: 0, hours: 8, tierHours: null, reason: "pto" },
  ];
  const payroll = calculateWeek({
    settings,
    week,
    hours: { mario: { hours: 40, source: "manual" }, corley: { hours: 40, source: "manual" } },
    priorRates: { mario: [], corley: [] },
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  });
  const mario = payroll.techs.find((person) => person.id === "mario");
  const corley = payroll.techs.find((person) => person.id === "corley");
  assert.equal(earnedTier(settings.technicians.find((person) => person.id === "mario"), 40).rate, 23.75);
  assert.equal(mario.ptoRate, 20);
  assert.equal(mario.ptoPay, 160);
  assert.equal(mario.totalPay, money(650 + 800 + 160));
  assert.equal(corley.ptoPay, 0);
  assert.equal(corley.ptoRate, 0);
  assert.equal(corley.salaryPay, 1600);
  assert.equal(corley.totalPay, 2405);
  const saved = mergeSettings({
    technicians: [{ ...settings.technicians.find((person) => person.id === "corley"), baseKind: "fixed", baseAmount: 1200 }],
  });
  assert.equal(saved.technicians.find((person) => person.id === "corley").baseAmount, 0);
  assert.equal(saved.technicians.find((person) => person.id === "corley").baseKind, "none");
  assert.equal(settings.technicians.find((person) => person.id === "corley").baseAmount, 0);
});

test("writer leftover is split by tenure and a negative leftover pays zero", () => {
  assert.equal(tenureShare("2024-02-07", "2026-12-10").percent, 30);
  assert.equal(writerTenure({ hireDate: "2024-02-07", experienceYears: 5 }, "2026-12-10").percent, 70);
  assert.equal(writerTenure({ hireDate: "2024-02-07", experienceYears: 5 }, "2026-12-10").source, "experience");
  assert.equal(tenureShare("2026-01-19", "2026-12-10").percent, 0);
  assert.equal(tenureShare("2026-01-19", "2028-01-18").percent, 0);
  assert.equal(tenureShare("2026-01-19", "2028-01-19").percent, 30);
  const kody = settings.writers.people.find((person) => person.id === "kody");
  const andrea = settings.writers.people.find((person) => person.id === "andrea");
  assert.equal(kody.hireDate, "2024-02-07");
  assert.equal(kody.experienceYears, 5);
  assert.equal(andrea.hireDate, "2026-01-19");
  assert.equal(andrea.experienceYears, null);
  assert.equal(writerTenure(kody, "2026-12-10").percent, 70);
  assert.equal(writerTenure(andrea, "2028-01-18").percent, 0);
  assert.equal(writerTenure(andrea, "2028-01-19").percent, 30);
  const people = [
    { id: "a", name: "Writer A", aliases: [], baseSalary: 1000, payStyle: "salary", hireDate: "2020-01-01", inPool: true, splitPercent: 0 },
    { id: "b", name: "Writer B", aliases: [], baseSalary: 880, payStyle: "hourly", hireDate: "2025-01-01", inPool: true, splitPercent: 100 },
  ];
  const writerSettings = { ...settings, writers: { commissionPercent: 8, baseSalaries: 0, people } };
  const paid = calculateWeek({
    settings: writerSettings,
    week: emptyWeekState(),
    hours: {},
    priorRates: {},
    writerSales: { a: { amount: 30000, source: "manual" }, b: { amount: 20000, source: "manual" } },
    tows: [],
    today: "2026-12-10",
  });
  assert.equal(paid.writers.sales, 50000);
  assert.equal(paid.writers.commission, 4000);
  assert.equal(paid.writers.baseSalaries, 1880);
  assert.equal(paid.writers.pool, 2120);
  assert.equal(paid.writers.people.find((person) => person.id === "a").share, 1484);
  assert.equal(paid.writers.people.find((person) => person.id === "b").share, 0);
  assert.equal(paid.writers.undistributed, 636);
  const short = calculateWeek({
    settings: writerSettings,
    week: emptyWeekState(),
    hours: {},
    priorRates: {},
    writerSales: { a: { amount: 1000, source: "manual" }, b: { amount: 0, source: "manual" } },
    tows: [],
    today: "2026-12-10",
  });
  assert.equal(short.writers.pool, money(80 - 1880));
  assert.equal(short.writers.people.every((person) => person.share === 0), true);
  assert.ok(short.writers.checks.some((check) => check.code === "negative_pay" && /Nothing carries forward/.test(check.message)));
});

test("writer base is the settings default until the week overrides it", () => {
  const sales = 14071.19 + 27450.3;
  const commission = money(sales * 0.08);
  const plain = calculateWeek(techInput({ stacy: 40, andrew: 40, cook: 40 }));
  assert.equal(plain.writers.baseSalaries, 1880);
  assert.equal(plain.writers.pool, money(commission - 1880));
  const week = calculateWeek({
    ...techInput({ stacy: 40, andrew: 40, cook: 40 }),
    week: { ...emptyWeekState(), writerBaseSalaries: 1500 },
  });
  assert.equal(week.writers.baseSalaries, 1500);
  assert.equal(week.writers.pool, money(commission - 1500));
  const high = calculateWeek({
    ...techInput({ stacy: 40, andrew: 40, cook: 40 }),
    week: { ...emptyWeekState(), writerBaseSalaries: 1920 },
  });
  assert.equal(high.writers.pool, money(commission - 1920));
});

test("fees are not subtracted and parts cost stays optional", () => {
  const live = { profitSales: 31025.12, partsOther: 40, sublet: 525.12, partsCost: 9100, feesCost: 40, source: "end_of_day_profit_summary" };
  const plain = calculateWeek({ settings, week: emptyWeekState(), hours: {}, priorRates: {}, writerSales: {}, tows: [], today: "2026-12-10", managerLive: live });
  assert.equal(plain.manager.partsOther, 0);
  assert.equal(plain.manager.profit, money(31025.12 - 525.12));
  const withParts = calculateWeek({
    settings: { ...settings, manager: { ...settings.manager, subtractPartsCost: true } },
    week: emptyWeekState(), hours: {}, priorRates: {}, writerSales: {}, tows: [], today: "2026-12-10", managerLive: live,
  });
  assert.equal(withParts.manager.partsOther, 9100);
});

test("Call Analysis xlsx with Towbook x: tags still returns rows", () => {
  const bytes = new Uint8Array(readFileSync(new URL("./fixtures/call-analysis-prefixed.xlsx", import.meta.url)));
  const rows = rowsFromXlsx(bytes);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]["Call Number"], "3511");
  assert.equal(rows[0].Driver, "ZOE WHITE");
  assert.equal(rows[0].Dispatched, "2026-11-26 16:39");
  assert.equal(rows[0]["Towing Services Sub Total"], "228.35");
  assert.equal(rows[1]["Call Number"], "3509");
  const imported = callAnalysisCalls(rows, settings, (date) => date);
  assert.equal(imported.calls.length, 2);
  assert.equal(imported.calls[0].driverId, "zoe");
  assert.equal(imported.calls[0].minute, 16 * 60 + 39);
});

test("Call Analysis xlsx pays Zoe on the towing subtotal only", async () => {
  const bytes = new Uint8Array(readFileSync(new URL("./fixtures/call-analysis.xlsx", import.meta.url)));
  const rows = rowsFromXlsx(bytes);
  const imported = callAnalysisCalls(rows, settings, (date) => date);
  assert.deepEqual(imported.skipped, ["3512: not completed"]);
  assert.equal(imported.calls.length, 1);
  const zoe = imported.calls[0];
  assert.equal(zoe.externalId, "3511");
  assert.equal(zoe.driverId, "zoe");
  assert.equal(zoe.entryDate, "2026-11-30");
  assert.equal(zoe.minute, 18 * 60 + 29);
  const paid = payTowCall(zoe, settings.drivers.find((driver) => driver.id === "zoe"), settings);
  assert.equal(paid.onCall, true);
  assert.equal(paid.base, 228.35);
  assert.equal(needsInvoiceDetail(zoe), true);
  assert.ok(paid.checks.some((check) => check.code === "invoice_detail"));
  const confirmed = mergeInvoiceFees([zoe], [{ callNumber: "3511", fuelSurcharge: 28.35, adminFee: 0 }]).calls[0];
  const corrected = payTowCall(confirmed, settings.drivers.find((driver) => driver.id === "zoe"), settings);
  assert.equal(corrected.base, 200);
  assert.equal(corrected.commission, 60);
  assert.equal(needsInvoiceDetail(confirmed), false);
  const call3509 = payTowCall({ ...zoe, externalId: "3509", grossServices: 1071.79, fuelSurcharge: 126.34, adminFee: 135 }, settings.drivers.find((driver) => driver.id === "zoe"), settings);
  assert.equal(call3509.base, 810.45);
  const call3513 = payTowCall({ ...zoe, externalId: "3513", grossServices: 500, fuelSurcharge: 114.35, adminFee: 135 }, settings.drivers.find((driver) => driver.id === "zoe"), settings);
  assert.equal(call3513.base, money(500 - 114.35 - 135));
  const dumped = JSON.stringify(imported.calls);
  assert.equal(dumped.includes("1SYNTHETICVIN0001"), false);
  assert.equal(dumped.includes("secret customer note"), false);
  assert.equal(dumped.includes("100 Main St"), false);
});

test("payroll PIN compare and lockout", async () => {
  assert.equal(verifyPin("1234", "1234"), true);
  assert.equal(verifyPin("1235", "1234"), false);
  assert.equal(verifyPin("abcd", "1234"), false);
  let state = { failures: 0, lockedUntil: 0 };
  for (let attempt = 0; attempt < 4; attempt += 1) state = pinAttempt(state, 1_000, false).state;
  const locked = pinAttempt(state, 1_000, false);
  assert.equal(locked.state.lockedUntil, 1_000 + 15 * 60 * 1000);
  assert.equal(pinAttempt(locked.state, locked.state.lockedUntil - 1, true).status, "locked");
  const cookie = await payrollSessionCookie("1234", 1_000);
  const header = cookie.split(";")[0];
  assert.equal(await payrollSessionValid(header, "1234", 1_000), true);
  assert.equal(await payrollSessionValid(header, "9999", 1_000), false);
  const stored = await hashPin("2468", 1_000);
  assert.equal(await verifyStoredPin("2468", stored.salt, stored.hash, stored.iterations), true);
  assert.equal(await verifyStoredPin("2469", stored.salt, stored.hash, stored.iterations), false);
  assert.equal(stored.hash.includes("2468"), false);
  const signed = await payrollSessionCookie(stored.hash, 1_000);
  assert.equal(await payrollSessionValid(signed.split(";")[0], stored.hash, 1_000), true);
  assert.equal(await payrollSessionValid(signed.split(";")[0], "2468", 1_000), false);
  const botKey = randomBotKey();
  const botHash = await hashBotKey(botKey);
  assert.equal(botKey.length, 64);
  assert.equal(await authorizeBotKey(botKey, "", botHash), "ok");
  assert.equal(await authorizeBotKey("nope", "", botHash), "invalid");
  assert.equal(await authorizeBotKey("", "", ""), "missing");
  assert.equal(await authorizeBotKey("worker-secret", "worker-secret", "different-hash"), "ok");
  const replacement = randomBotKey();
  assert.equal(await authorizeBotKey(botKey, "", await hashBotKey(replacement)), "invalid");
  assert.equal(await authorizeBotKey(replacement, "", await hashBotKey(replacement)), "ok");
  assert.equal(pinScreenForStatus(0, null), "error");
  assert.equal(pinScreenForStatus(401, { error: "Sign in required" }), "error");
  assert.equal(pinScreenForStatus(200, { configured: false, source: "create" }), "create");
  assert.equal(pinScreenForStatus(200, { configured: true, source: "stored", authenticated: false }), "enter");
  assert.equal(pinScreenForStatus(200, { configured: true, source: "secret", authenticated: true }), "ready");
  const statusRequest = payrollSessionRequest(5);
  assert.equal(statusRequest.url, "/api/payroll/session?_=5");
  assert.equal(statusRequest.init.cache, undefined);
  assert.equal(statusRequest.init.headers, undefined);
  const deadline = pinStatusTimeout(15);
  await assert.rejects(deadline.promise, /timeout/);
  assert.equal(PIN_HASH_ITERATIONS, 10_000);
  assert.ok(PIN_HASH_ITERATIONS <= PIN_HASH_ITERATION_CAP);
  assert.equal(pinSaveError(500, "<html>Error 1101</html>"), "Error 1101");
  assert.equal(pinSaveError(503, "<html><title>Worker exceeded resource limits</title>Error 1102</html>"), "Worker exceeded resource limits Error 1102");
  assert.equal(pinSaveError(500, JSON.stringify({ error: "Pbkdf2 failed: iteration counts above 100000 are not supported" })), "Pbkdf2 failed: iteration counts above 100000 are not supported");
  assert.equal(pinSaveError(500, ""), "Could not save the PIN (500).");
  const saved = payrollNoStore(Response.json({ ok: true }, { headers: { "Set-Cookie": "delta_payroll_session=1.sig; Path=/; HttpOnly; Secure; SameSite=Strict" } }));
  assert.equal(saved.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(saved.headers.getSetCookie(), ["delta_payroll_session=1.sig; Path=/; HttpOnly; Secure; SameSite=Strict"]);
  const overCap = await hashPin("1357", PIN_HASH_ITERATION_CAP + 50);
  assert.equal(overCap.iterations, PIN_HASH_ITERATION_CAP);
  assert.equal(await verifyStoredPin("1357", overCap.salt, overCap.hash, overCap.iterations), true);
});

test("cash needed is a flag until an amount is typed, and Devin's cash stays off the QuickBooks lines", () => {
  const settings = defaultSettings();
  const fat = calculateWeek({
    settings,
    week: emptyWeekState(),
    hours: { stacy: { hours: 60, source: "manual" }, andrew: { hours: 40, source: "manual" } },
    priorRates: {},
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  });
  const stacy = fat.techs.find((person) => person.id === "stacy");
  const andrew = fat.techs.find((person) => person.id === "andrew");
  assert.ok(stacy.totalPay > 3000);
  assert.equal(stacy.cashNeeded, true);
  assert.equal(stacy.cashPay, 0);
  assert.equal(stacy.checkPay, stacy.totalPay);
  assert.equal(stacy.qbBilledHoursLine, money(stacy.totalPay - 1800));
  assert.ok(stacy.checks.some((check) => check.code === "cash_needed"));
  assert.ok(andrew.totalPay < 3000);
  assert.equal(andrew.cashNeeded, false);
  const typed = calculateWeek({
    settings,
    week: { ...emptyWeekState(), cashPay: { stacy: 800 } },
    hours: { stacy: { hours: 60, source: "manual" } },
    priorRates: {},
    writerSales: {},
    tows: [],
    today: "2026-12-10",
  }).techs.find((person) => person.id === "stacy");
  assert.equal(typed.cashPay, 800);
  assert.equal(typed.checkPay, money(typed.totalPay - 800));
  assert.equal(typed.qbBilledHoursLine, money(stacy.qbBilledHoursLine - 800));
  assert.equal(typed.qbBasePay, 1800);
  const corley = fat.techs.find((person) => person.id === "corley");
  assert.equal(corley.cashPay, 500);
  assert.equal(corley.checkPay, 2405);
  assert.equal(corley.qbBilledHoursLine, 300);
  assert.equal(corley.salaryPay, 1600);
  assert.equal(corley.nonWage, 505);
  const kept = mergeSettings({ technicians: settings.technicians.map((tech) => ({ ...tech, defaultCashPay: undefined, cashNeededThreshold: undefined, cashMode: undefined })) });
  assert.equal(kept.technicians.find((person) => person.id === "stacy").cashNeededThreshold, 3000);
  assert.equal(kept.technicians.find((person) => person.id === "corley").defaultCashPay, 500);
  assert.equal(kept.technicians.find((person) => person.id === "corley").cashMode, "addition");
  assert.ok(weekStartsForYear(2026, 3).length >= 52);
  assert.equal(weekStartsForYear(2026, 3)[0] <= "2026-01-01", true);
});

test("prior PTO rates are earned tiers from earlier sheet weeks", () => {
  const rates = earnedRatesBefore(history.techs, "Williams", "2026-07-09", 26);
  assert.ok(rates.length > 0);
  assert.ok(rates.every((rate) => rate >= 45 && rate <= 58.25));
});

function call(overrides) {
  return {
    id: "c", weekStart: "2026-12-09", driverId: "josh", batchId: "t", kind: "call",
    entryDate: "2026-12-04", minute: 19 * 60, description: "Smith", ticketTotal: 0,
    excluded: {}, lines: [], commissionOverride: null, hoursClass: "auto", addonKind: "", addonAmount: 0, note: "",
    ...overrides,
  };
}

function direct(driverId, date, amounts) {
  return amounts.map((amount, index) => call({
    id: `${driverId}-${index}`, driverId, entryDate: date, minute: null,
    description: `sheet ${index + 1}`, ticketTotal: null, commissionOverride: amount,
  }));
}

function addon(driverId, date, addonKind, addonAmount) {
  return call({ id: `${driverId}-addon`, driverId, kind: "addon", entryDate: date, minute: null, addonKind, addonAmount, commissionOverride: null });
}
