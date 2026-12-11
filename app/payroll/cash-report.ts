import { payWeekContaining } from "./engine.ts";
import { payrollFor } from "./service.ts";
import { listWeekInputs, writeWeekCash, type Sql } from "./store.ts";
import type { PayrollSettings } from "./types.ts";

export type CashWeekSummary = {
  weekStart: string;
  weekEnd: string;
  locked: boolean;
  finalized: boolean;
  saved: boolean;
  totalCash: number;
  totalCheck: number;
  combinedPay: number;
};

export type CashYearLine = {
  id: string;
  name: string;
  weekStart: string;
  weekEnd: string;
  cashPay: number;
  checkPay: number;
  grossPay: number;
};

export async function cashYearReport(db: Sql, settings: PayrollSettings, year: number) {
  const saved = await listWeekInputs(db);
  const weeks: CashWeekSummary[] = [];
  const lines: CashYearLine[] = [];
  for (const weekStart of saved) {
    const range = payWeekContaining(weekStart, settings.weekStartDay);
    if (!range.start.startsWith(String(year)) && !range.end.startsWith(String(year))) continue;
    const bundle = await payrollFor(db, range.start, settings);
    await writeWeekCash(db, range.start, bundle.payroll.techs);
    weeks.push({
      weekStart: bundle.weekStart,
      weekEnd: bundle.weekEnd,
      locked: bundle.locked,
      finalized: bundle.finalized,
      saved: true,
      totalCash: bundle.payroll.totalCash,
      totalCheck: bundle.payroll.totalCheck,
      combinedPay: bundle.payroll.combinedPay,
    });
    for (const tech of bundle.payroll.techs) {
      lines.push({ id: tech.id, name: tech.name, weekStart: bundle.weekStart, weekEnd: bundle.weekEnd, cashPay: tech.cashPay, checkPay: tech.checkPay, grossPay: tech.totalPay });
    }
  }
  const ytd = new Map<string, { id: string; name: string; cashPay: number }>();
  for (const line of lines) {
    const current = ytd.get(line.id) ?? { id: line.id, name: line.name, cashPay: 0 };
    current.cashPay = Math.round((current.cashPay + line.cashPay + Number.EPSILON) * 100) / 100;
    ytd.set(line.id, current);
  }
  return { year, weeks, lines, ytd: [...ytd.values()] };
}
