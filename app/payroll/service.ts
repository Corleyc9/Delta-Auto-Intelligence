import { centralCalendarDay } from "../lib/calendar.ts";
import { findPerson, payWeekContaining, sheetDueDate, sheetMissingChecks, calculateWeek, type TowCall } from "./engine.ts";
import { earnedRatesBefore, type HistoryTechWeek } from "./report.ts";
import historyJson from "./sheet-history.json";
import { readSettings, readShopFinancials, readTows, readWeek, type Sql } from "./store.ts";
import type { PayrollSettings, WeekState } from "./types.ts";

const history = historyJson as { techs: HistoryTechWeek[] };

export type LiveSources = {
  technicians: Array<{ name: string; billedHours: number }>;
  writers: Array<{ name: string; posted: number | null }>;
  shop: { totalSales: number; grossProfit: number; laborSales: number; capturedAt: string } | null;
  notes: string[];
};

export async function loadSources(db: Sql, weekStart: string): Promise<LiveSources> {
  const shop = await db.prepare(
    `SELECT start_date, end_date, total_sales, gross_profit, labor_sales, technicians_json, captured_at
     FROM shop_snapshots WHERE start_date = ? ORDER BY captured_at DESC LIMIT 1`,
  ).bind(weekStart).first<Record<string, unknown>>();
  const writers = await db.prepare(
    `SELECT writers_json, captured_at FROM service_writer_snapshots WHERE start_date = ? ORDER BY captured_at DESC, id DESC LIMIT 1`,
  ).bind(weekStart).first<Record<string, unknown>>();
  let technicians: Array<{ name: string; billedHours: number }> = [];
  if (shop?.technicians_json) {
    const parsed = JSON.parse(String(shop.technicians_json)) as { technicians?: Array<{ name: string; billedHours: number }> } | Array<{ name: string; billedHours: number }>;
    const list = Array.isArray(parsed) ? parsed : parsed.technicians ?? [];
    technicians = list.map((item) => ({ name: String(item.name || ""), billedHours: Number(item.billedHours) || 0 })).filter((item) => item.name);
  }
  const writerRows: Array<{ name: string; posted: number | null }> = [];
  if (writers?.writers_json) {
    const list = JSON.parse(String(writers.writers_json)) as Array<{ name?: string; totalSold?: number; statuses?: Record<string, { amount?: number }> }>;
    for (const writer of list) {
      const posted = writer.statuses?.Posted?.amount;
      writerRows.push({ name: String(writer.name || ""), posted: posted == null ? null : Number(posted) || 0 });
    }
  }
  return {
    technicians,
    writers: writerRows,
    shop: shop ? {
      totalSales: Number(shop.total_sales) || 0,
      grossProfit: Number(shop.gross_profit) || 0,
      laborSales: Number(shop.labor_sales) || 0,
      capturedAt: String(shop.captured_at || ""),
    } : null,
    notes: [
      "Billed hours are Tekmetric Technician Hours, column Billed Time, stored by the shop reader.",
      "Writer sales are the Realtime Service Writer report, Posted column.",
      "Manager profit sales, parts/other, and sublet come from the shop reader's End of Day Profit Summary, or Profit Details totals when that report is favorited.",
      "Tow calls come from a Towbook CSV export or from the shop reader when Towbook is signed in. The paper sheet is the reconciliation, not the only record.",
    ],
  };
}

export function hoursFor(settings: PayrollSettings, week: WeekState, sources: LiveSources) {
  const hours: Record<string, { hours: number; source: "tekmetric" | "manual" | "missing" }> = {};
  for (const plan of settings.technicians) {
    if (week.hourOverrides[plan.id] != null) {
      hours[plan.id] = { hours: week.hourOverrides[plan.id], source: "manual" };
      continue;
    }
    const live = sources.technicians.find((tech) => findPerson([plan], tech.name));
    hours[plan.id] = live ? { hours: live.billedHours, source: "tekmetric" } : { hours: 0, source: "missing" };
  }
  return hours;
}

export function salesFor(settings: PayrollSettings, week: WeekState, sources: LiveSources) {
  const sales: Record<string, { amount: number; source: "tekmetric" | "manual" | "missing" }> = {};
  for (const person of settings.writers.people) {
    if (week.writerSales[person.id] != null) {
      sales[person.id] = { amount: week.writerSales[person.id], source: "manual" };
      continue;
    }
    const live = sources.writers.find((writer) => findPerson([person], writer.name));
    sales[person.id] = live && live.posted != null ? { amount: live.posted, source: "tekmetric" } : { amount: 0, source: "missing" };
  }
  return sales;
}

export function priorRatesFor(settings: PayrollSettings, weekStart: string) {
  const rates: Record<string, number[]> = {};
  for (const plan of settings.technicians) {
    rates[plan.id] = plan.payStyle === "straight"
      ? []
      : earnedRatesBefore(history.techs, plan.sheetName, weekStart, settings.ptoAverageWeeks);
  }
  return rates;
}

export async function payrollFor(db: Sql, weekStart: string, settings?: PayrollSettings) {
  const resolved = settings ?? await readSettings(db);
  const week = await readWeek(db, weekStart);
  const tows = (await readTows(db, weekStart)).map(normalizeStoredCall);
  const sources = await loadSources(db, weekStart);
  const financials = await readShopFinancials(db, weekStart);
  const today = centralCalendarDay();
  const range = payWeekContaining(weekStart, resolved.weekStartDay);
  const payroll = calculateWeek({
    settings: resolved,
    week,
    hours: hoursFor(resolved, week, sources),
    priorRates: priorRatesFor(resolved, weekStart),
    writerSales: salesFor(resolved, week, sources),
    tows,
    today,
    asOf: range.end,
    managerLive: financials,
  });
  const present = new Set(tows.map((call) => call.driverId));
  payroll.checks.push(...sheetMissingChecks({ settings: resolved, weekStart, today, driversWithEntries: present }));
  return {
    weekStart: range.start,
    weekEnd: range.end,
    due: sheetDueDate(range.start, resolved.weekStartDay, resolved.sheetDueDay),
    locked: week.locked,
    finalized: week.finalized,
    week,
    sources,
    financials,
    payroll,
    tows,
  };
}

function normalizeStoredCall(call: TowCall): TowCall {
  return { ...call, externalId: call.externalId ?? null, source: call.source ?? "manual" };
}

export function employeeList(settings: PayrollSettings) {
  return [
    ...settings.technicians.filter((tech) => tech.active).map((tech) => ({ id: tech.id, name: tech.name, role: "technician" })),
    ...settings.writers.people.map((person) => ({ id: person.id, name: person.name, role: "writer" })),
    { id: "manager", name: settings.manager.name, role: "manager" },
    ...settings.drivers.map((driver) => ({ id: driver.id, name: driver.name, role: "driver" })),
  ];
}

export function filterPayroll(bundle: Awaited<ReturnType<typeof payrollFor>>, employee: string) {
  if (!employee) return bundle.payroll;
  const settingsPeople = employee;
  return {
    ...bundle.payroll,
    techs: bundle.payroll.techs.filter((tech) => tech.id === settingsPeople || tech.name.toLowerCase() === employee.toLowerCase()),
    writers: {
      ...bundle.payroll.writers,
      people: bundle.payroll.writers.people.filter((person) => person.id === employee || person.name.toLowerCase() === employee.toLowerCase()),
    },
    drivers: bundle.payroll.drivers.filter((driver) => driver.id === employee || driver.name.toLowerCase() === employee.toLowerCase()),
  };
}

export type { TowCall };
