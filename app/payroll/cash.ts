import type { CashMode } from "./types.ts";

export function moneyCash(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export type SettledCash = {
  cashMode: CashMode;
  /** Amount paid in cash this week. Split mode stays 0 until someone types it. */
  cashPay: number;
  /** What remains on the check. Never below zero. */
  checkPay: number;
  /** Gross pay is over this employee's cash threshold. */
  cashNeeded: boolean;
  threshold: number | null;
  qbBasePay: number;
  qbBilledHoursLine: number | null;
  /** Check plus cash. Addition mode counts the cash on top of the QuickBooks check. */
  payTotal: number;
};

/**
 * Split mode does not invent an overflow amount. Cash stays at the typed value
 * (or the default, which is 0 for techs) until someone enters it.
 * Addition mode keeps the QuickBooks lines and tracks cash beside them.
 */
export function settleCash(input: {
  grossPay: number;
  mode?: CashMode;
  defaultCashPay?: number;
  threshold?: number | null;
  override?: number | null;
  qbBasePay: number;
  qbBilledHoursLine: number | null;
}): SettledCash {
  const cashMode: CashMode = input.mode === "addition" ? "addition" : "split";
  const threshold = input.threshold == null || !Number.isFinite(Number(input.threshold)) ? null : Number(input.threshold);
  const fallback = Math.max(0, Number(input.defaultCashPay) || 0);
  const typed = input.override == null || !Number.isFinite(Number(input.override)) ? null : Math.max(0, Number(input.override));
  const requested = typed == null ? (cashMode === "addition" ? fallback : fallback) : typed;
  const gross = moneyCash(input.grossPay);
  const cashNeeded = threshold != null && gross > threshold + 1e-9;
  let qbBasePay = moneyCash(input.qbBasePay);
  let qbBilledHoursLine = input.qbBilledHoursLine == null ? null : moneyCash(input.qbBilledHoursLine);
  if (cashMode === "addition") {
    const cashPay = moneyCash(Math.max(0, requested));
    const checkPay = moneyCash(Math.max(0, gross));
    return { cashMode, cashPay, checkPay, cashNeeded, threshold, qbBasePay, qbBilledHoursLine, payTotal: moneyCash(checkPay + cashPay) };
  }
  const cashPay = moneyCash(Math.min(Math.max(0, requested), Math.max(0, gross)));
  const checkPay = moneyCash(Math.max(0, gross - cashPay));
  let remaining = cashPay;
  if (qbBilledHoursLine != null && remaining > 0) {
    const take = Math.min(Math.max(0, qbBilledHoursLine), remaining);
    qbBilledHoursLine = moneyCash(qbBilledHoursLine - take);
    remaining = moneyCash(remaining - take);
  }
  if (remaining > 0) {
    const take = Math.min(Math.max(0, qbBasePay), remaining);
    qbBasePay = moneyCash(qbBasePay - take);
  }
  return { cashMode, cashPay, checkPay, cashNeeded, threshold, qbBasePay, qbBilledHoursLine, payTotal: gross };
}

export function cashCsv(rows: Array<{ name: string; weekStart: string; weekEnd: string; cashPay: number; checkPay: number; grossPay: number }>): string {
  const lines = ["employee,week_start,week_end,cash_pay,check_pay,gross_pay"];
  const cell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
  for (const row of rows) {
    lines.push([row.name, row.weekStart, row.weekEnd, row.cashPay, row.checkPay, row.grossPay].map(cell).join(","));
  }
  return lines.join("\n");
}
