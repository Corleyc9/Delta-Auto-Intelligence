import { settleCash } from "./cash.ts";
import type {
  Adjustment,
  BusinessHours,
  DriverPlan,
  PayrollCheck,
  PayrollSettings,
  TechPlan,
  Tier,
  WeekState,
} from "./types.ts";

export function money(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** 5+ years is 70%, 2–5 is 30%, under 2 is 0%. */
export function tenureFromYears(years: number): { years: number; percent: number } {
  const whole = Math.floor(years);
  if (whole >= 5) return { years: whole, percent: 70 };
  if (whole >= 2) return { years: whole, percent: 30 };
  return { years: Math.max(0, whole), percent: 0 };
}

/** Full years from hire date through the pay week. */
export function tenureShare(hireDate: string, asOf: string): { years: number; percent: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return { years: 0, percent: 0 };
  const [hireYear, hireMonth, hireDay] = hireDate.split("-").map(Number);
  const [asOfYear, asOfMonth, asOfDay] = asOf.split("-").map(Number);
  let years = asOfYear - hireYear;
  if (asOfMonth < hireMonth || (asOfMonth === hireMonth && asOfDay < hireDay)) years -= 1;
  return tenureFromYears(years);
}

/** Total experience wins. A blank experience field falls back to time since the hire date. */
export function writerTenure(person: { hireDate?: string; experienceYears?: number | null }, asOf: string): { years: number; percent: number; source: "experience" | "hire_date" } {
  if (person.experienceYears != null && Number.isFinite(person.experienceYears)) {
    return { ...tenureFromYears(person.experienceYears), source: "experience" };
  }
  return { ...tenureShare(person.hireDate || "", asOf), source: "hire_date" };
}

export function payWeekContaining(date: string, weekStartDay = 3): { start: string; end: string } {
  const cursor = new Date(`${date}T12:00:00Z`);
  const daysBack = (cursor.getUTCDay() - weekStartDay + 7) % 7;
  cursor.setUTCDate(cursor.getUTCDate() - daysBack);
  const start = cursor.toISOString().slice(0, 10);
  cursor.setUTCDate(cursor.getUTCDate() + 6);
  return { start, end: cursor.toISOString().slice(0, 10) };
}

export function addDays(date: string, days: number): string {
  const cursor = new Date(`${date}T12:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

/** Wednesday-start weeks (or the configured start) that touch this calendar year. */
export function weekStartsForYear(year: number, weekStartDay = 3): string[] {
  const first = payWeekContaining(`${year}-01-01`, weekStartDay).start;
  const last = payWeekContaining(`${year}-12-31`, weekStartDay).start;
  const starts: string[] = [];
  let cursor = first;
  while (cursor <= last && starts.length < 60) {
    starts.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return starts;
}

/** First sheet-due weekday on or after the pay week starts. */
export function sheetDueDate(weekStart: string, weekStartDay: number, dueDay: number): string {
  const offset = (dueDay - weekStartDay + 7) % 7;
  return addDays(weekStart, offset);
}

export function parseClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function formatClock(minute: number): string {
  const hour = Math.floor(minute / 60);
  const min = minute % 60;
  return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export type HoursClass = "auto" | "on_call" | "business";

export function classifyCall(input: {
  date: string;
  minute: number | null;
  hoursClass: HoursClass;
  businessHours: BusinessHours;
  holidays: Array<{ date: string }>;
  holidayCountsAsOnCall: boolean;
}): { onCall: boolean; reason: string } {
  if (input.hoursClass === "on_call") return { onCall: true, reason: "Marked on-call" };
  if (input.hoursClass === "business") return { onCall: false, reason: "Marked business hours" };
  if (input.holidayCountsAsOnCall && input.holidays.some((holiday) => holiday.date === input.date)) {
    return { onCall: true, reason: "Shop holiday counts as on-call all day" };
  }
  const weekday = new Date(`${input.date}T12:00:00Z`).getUTCDay();
  if (!input.businessHours.days.includes(weekday)) {
    return { onCall: true, reason: weekday === 0 || weekday === 6 ? "Weekend" : "Outside the business-day list" };
  }
  if (input.minute == null) return { onCall: false, reason: "No time, so this is not classified as on-call" };
  if (input.minute < input.businessHours.startMinute) return { onCall: true, reason: "Before business hours" };
  if (input.minute > input.businessHours.endMinute) return { onCall: true, reason: "After business hours" };
  return { onCall: false, reason: "Business hours" };
}

export type TowLine = { category: string; amount: number };

export type TowCall = {
  id: string;
  weekStart: string;
  driverId: string;
  batchId: string;
  kind: "call" | "no_call_night" | "addon";
  entryDate: string;
  minute: number | null;
  description: string;
  ticketTotal: number | null;
  excluded: Record<string, number>;
  lines: TowLine[];
  /** Set to pay this commission instead of base × percent. Historical sheet rows use this. */
  commissionOverride: number | null;
  hoursClass: HoursClass;
  addonKind: "" | "night" | "weekday";
  addonAmount: number;
  note: string;
  /** Towbook call or invoice number. Re-importing the same number replaces the row. */
  externalId?: string | null;
  /** towbook imports, sheet entries from Cfo, or a manual UI row. */
  source?: "towbook" | "sheet" | "manual";
  /** Towing Services Sub Total + Recovery. This gross already includes fuel surcharge and any admin fee. */
  grossServices?: number | null;
  /** Null until someone reads the invoice. 0 means confirmed there is none. */
  fuelSurcharge?: number | null;
  adminFee?: number | null;
  otherExcluded?: number | null;
  otherExcludedNote?: string;
};

export type TowCallPay = TowCall & {
  driverName: string;
  ticket: number;
  excludedTotal: number;
  base: number;
  percent: number;
  onCall: boolean;
  classReason: string;
  commission: number;
  stipend: number;
  pay: number;
  checks: PayrollCheck[];
};

const excludedIds = (settings: PayrollSettings) => new Set(settings.excludedCategories.map((category) => category.id));

/** A Towbook import still needs the Dispatch Editor invoice until fuel and admin are set. 0 is a real answer. */
export function needsInvoiceDetail(call: TowCall): boolean {
  if (call.kind !== "call" || call.source !== "towbook" || call.commissionOverride != null) return false;
  return call.fuelSurcharge == null || call.adminFee == null;
}

export function callBase(call: TowCall, settings: PayrollSettings): { ticket: number; excludedTotal: number; base: number } {
  if (call.grossServices != null) {
    const fuel = call.fuelSurcharge ?? 0;
    const admin = call.adminFee ?? 0;
    const other = call.otherExcluded ?? 0;
    const excludedTotal = money(fuel + admin + other);
    return { ticket: money(call.grossServices), excludedTotal, base: money(call.grossServices - excludedTotal) };
  }
  const excluded = excludedIds(settings);
  if (call.lines.length) {
    let ticket = 0;
    let excludedTotal = 0;
    let base = 0;
    for (const line of call.lines) {
      const amount = Number(line.amount) || 0;
      ticket += amount;
      if (excluded.has(line.category)) excludedTotal += amount;
      else base += amount;
    }
    return { ticket: money(ticket), excludedTotal: money(excludedTotal), base: money(base) };
  }
  const ticket = Number(call.ticketTotal) || 0;
  const excludedTotal = money(Object.values(call.excluded).reduce((sum, amount) => sum + (Number(amount) || 0), 0));
  return { ticket: money(ticket), excludedTotal, base: money(ticket - excludedTotal) };
}

export function payTowCall(call: TowCall, driver: DriverPlan, settings: PayrollSettings): TowCallPay {
  const checks: PayrollCheck[] = [];
  const parts = call.kind === "call" ? callBase(call, settings) : { ticket: 0, excludedTotal: 0, base: 0 };
  if (needsInvoiceDetail(call)) {
    checks.push({
      code: "invoice_detail",
      severity: "warning",
      employee: driver.name,
      message: `Call ${call.externalId || call.description || ""} needs invoice detail. Fuel surcharge and admin fee are inside Towing Services. Provisional base is ${parts.base}.`,
    });
  }
  const classified = classifyCall({
    date: call.entryDate,
    minute: call.minute,
    hoursClass: call.hoursClass,
    businessHours: settings.businessHours,
    holidays: settings.holidays,
    holidayCountsAsOnCall: settings.holidayCountsAsOnCall,
  });
  let commission = 0;
  let stipend = 0;
  if (call.kind === "no_call_night") {
    stipend = money(call.addonAmount || driver.noCallNightAmount);
    const allowed = new Set([0, driver.noCallNightAmount, ...settings.towAddons]);
    if (!allowed.has(stipend)) {
      checks.push({ code: "addon", severity: "warning", employee: driver.name, message: `${driver.name} no-call stipend ${money(stipend)} is not the $${driver.noCallNightAmount} default or a known flat add-on.` });
    }
  } else if (call.kind === "addon") {
    stipend = money(call.addonAmount);
    if (stipend && !settings.towAddons.includes(stipend) && stipend !== driver.noCallNightAmount) {
      checks.push({ code: "addon", severity: "warning", employee: driver.name, message: `${driver.name} add-on ${stipend} is not one of ${settings.towAddons.join(", ")}.` });
    }
  } else if (call.commissionOverride != null && call.minute == null && call.hoursClass === "auto") {
    commission = money(call.commissionOverride);
    checks.push({
      code: "direct_commission",
      severity: "warning",
      employee: driver.name,
      message: `${driver.name} ${call.entryDate} pays a commission entered directly (${commission}), with no dispatch time to check against business hours.`,
    });
  } else if (!classified.onCall) {
    commission = 0;
    checks.push({
      code: "business_hours",
      severity: "warning",
      employee: driver.name,
      message: `${driver.name} ${call.entryDate} ${call.description || "call"} is during business hours, so it earns no commission.`,
    });
  } else if (call.commissionOverride != null) {
    commission = money(call.commissionOverride);
  } else {
    commission = money(parts.base * driver.commissionPercent);
  }
  for (const [category, amount] of Object.entries(call.excluded)) {
    if (!excludedIds(settings).has(category) && amount) {
      checks.push({ code: "unknown_category", severity: "warning", employee: driver.name, message: `Excluded “${category}” is not in the category list. It was still taken out of the base.` });
    }
  }
  return {
    ...call,
    driverName: driver.name,
    ...parts,
    percent: driver.commissionPercent,
    onCall: call.kind === "call" ? classified.onCall : call.kind === "no_call_night",
    classReason: call.kind === "call" ? classified.reason : call.kind === "no_call_night" ? "No-call on-call period" : "Flat add-on",
    commission,
    stipend,
    pay: money(commission + stipend),
    checks,
  };
}

export function parseLadder(text: string): Tier[] {
  const tiers: Tier[] = [];
  for (const part of text.split(/\s+/)) {
    const match = /^(\d+(?:\.\d+)?)@(\d+(?:\.\d+)?)$/.exec(part);
    if (match) tiers.push({ hours: Number(match[1]), rate: Number(match[2]) });
  }
  return tiers.sort((a, b) => a.hours - b.hours);
}

/** Highest rung the hours reach. Below the first rung, the first rung is the floor. */
export function earnedTier(plan: Pick<TechPlan, "payStyle" | "straightRate" | "tiers">, hours: number): Tier {
  if (plan.payStyle === "straight") return { hours: 0, rate: plan.straightRate };
  const tiers = [...plan.tiers].sort((a, b) => a.hours - b.hours);
  if (!tiers.length) return { hours: 0, rate: 0 };
  let chosen = tiers[0];
  for (const tier of tiers) if (hours + 1e-9 >= tier.hours) chosen = tier;
  return chosen;
}

export function tierByHours(plan: TechPlan, hours: number | null): Tier | null {
  if (hours == null) return null;
  return plan.tiers.find((tier) => tier.hours === hours) ?? (plan.payStyle === "straight" ? { hours: 0, rate: plan.straightRate } : null);
}

export function ptoRateFrom(rates: number[], weeks: number): { rate: number; used: number; complete: boolean } {
  const sample = rates.filter((rate) => Number.isFinite(rate)).slice(-weeks);
  if (!sample.length) return { rate: 0, used: 0, complete: false };
  const sum = sample.reduce((total, rate) => total + rate, 0);
  if (sample.length >= weeks) return { rate: sum / weeks, used: weeks, complete: true };
  return { rate: sum / sample.length, used: sample.length, complete: false };
}

export function findPerson<T extends { id: string; name: string; aliases: string[] }>(people: T[], query: string): T | undefined {
  const needle = query.trim().toLowerCase();
  if (!needle) return undefined;
  const exact = people.find((person) =>
    person.id.toLowerCase() === needle
    || person.name.toLowerCase() === needle
    || person.aliases.some((alias) => alias.toLowerCase() === needle));
  if (exact) return exact;
  const first = needle.split(/\s+/)[0];
  const byFirst = people.filter((person) =>
    person.name.toLowerCase().split(/\s+/)[0] === first
    || person.aliases.some((alias) => alias.toLowerCase().split(/\s+/)[0] === first));
  return byFirst.length === 1 ? byFirst[0] : undefined;
}

export type InvoiceFeePatch = {
  callNumber: string;
  fuelSurcharge?: number | null;
  adminFee?: number | null;
  otherExcluded?: number | null;
  otherExcludedNote?: string;
};

/** Copy invoice fees onto an imported call. Omitted fields stay as they are. 0 confirms none. */
export function mergeInvoiceFees(existing: TowCall[], patches: InvoiceFeePatch[]): { calls: TowCall[]; missing: string[] } {
  const calls = existing.map((call) => ({ ...call }));
  const missing: string[] = [];
  for (const patch of patches) {
    const callNumber = String(patch.callNumber || "");
    const call = calls.find((item) => item.externalId === callNumber);
    if (!call) { missing.push(callNumber); continue; }
    if (patch.fuelSurcharge !== undefined) call.fuelSurcharge = patch.fuelSurcharge;
    if (patch.adminFee !== undefined) call.adminFee = patch.adminFee;
    if (patch.otherExcluded !== undefined) call.otherExcluded = patch.otherExcluded;
    if (patch.otherExcludedNote !== undefined) call.otherExcludedNote = patch.otherExcludedNote.slice(0, 200);
  }
  return { calls, missing };
}

export function writeAllowed(week: { locked: boolean; finalized: boolean }, unlock: boolean): string | null {
  if ((week.locked || week.finalized) && !unlock) return "This week is locked. Pass unlock: true to write anyway.";
  return null;
}

export function upsertAdjustments(existing: Adjustment[], incoming: Adjustment[]): Adjustment[] {
  const map = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export function replaceTowBatch(existing: TowCall[], batchId: string, driverId: string, incoming: TowCall[]): TowCall[] {
  return [...existing.filter((call) => !(call.batchId === batchId && call.driverId === driverId)), ...incoming];
}

type TechPieces = {
  ptoHours: number;
  cashAdvance: number;
  reimbursement: number;
  extraPay: number;
  tierHours: number | null;
  tierNote: string;
};

function piecesFor(employeeId: string, adjustments: Adjustment[]): TechPieces {
  const mine = adjustments.filter((item) => item.employeeId === employeeId);
  let tierHours: number | null = null;
  let tierNote = "";
  let sawTier = false;
  for (const item of mine) {
    if (item.kind !== "tier_override") continue;
    sawTier = true;
    tierHours = item.tierHours;
    tierNote = item.reason;
  }
  return {
    ptoHours: mine.filter((item) => item.kind === "pto").reduce((sum, item) => sum + item.hours, 0),
    cashAdvance: mine.filter((item) => item.kind === "cash_advance").reduce((sum, item) => sum + item.amount, 0),
    reimbursement: mine.filter((item) => item.kind === "reimbursement").reduce((sum, item) => sum + item.amount, 0),
    extraPay: mine.filter((item) => item.kind === "bonus" || item.kind === "other").reduce((sum, item) => sum + item.amount, 0),
    tierHours: sawTier ? tierHours : null,
    tierNote,
  };
}

export type TechPayLine = {
  id: string;
  name: string;
  billedHours: number;
  hoursSource: "tekmetric" | "manual" | "missing";
  baseHours: number;
  earnedTierHours: number;
  earnedRate: number;
  tierHours: number;
  rate: number;
  tierSource: "earned" | "override";
  tierNote: string;
  paidAboveEarned: boolean;
  aboveEarnedDollars: number;
  production: number;
  base: number;
  baseKind: TechPlan["baseKind"];
  guaranteedBase: boolean;
  bonus: number;
  ptoHours: number;
  ptoRate: number;
  ptoWeeks: number;
  ptoComplete: boolean;
  ptoPay: number;
  cashAdvance: number;
  reimbursement: number;
  extraPay: number;
  net: number;
  totalPay: number;
  /** Check plus cash when cash is on top of the QuickBooks check. Otherwise the gross paycheck. */
  payTotal: number;
  cashPay: number;
  checkPay: number;
  cashNeeded: boolean;
  cashMode: TechPlan["cashMode"];
  cashNeededThreshold: number | null;
  /** Tier total minus the QuickBooks base. Null when the hourly rate has not been set. */
  qbBaseStyle: "hourly" | "weekly";
  baseHourlyRate: number;
  salaryPay: number;
  /** Reimbursement paid with the week and kept out of wages. */
  nonWage: number;
  qbBasePay: number;
  qbBilledHoursLine: number | null;
  checks: PayrollCheck[];
};

export type WriterPayLine = {
  id: string;
  name: string;
  sales: number;
  salesSource: "tekmetric" | "manual" | "missing";
  inPool: boolean;
  hireDate: string;
  tenureYears: number;
  tenureSource: "experience" | "hire_date";
  /** This week's base, used even when the tenure share is 0%. */
  baseSalary: number;
  splitPercent: number;
  share: number;
};

export type WeekPayroll = {
  techs: TechPayLine[];
  writers: { sales: number; commission: number; baseSalaries: number; pool: number; undistributed: number; people: WriterPayLine[]; checks: PayrollCheck[] };
  manager: { name: string; profitSales: number; partsOther: number; sublet: number; profit: number; bracketRate: number; rate: number; pay: number; source: string; partsCost: number; checks: PayrollCheck[] };
  drivers: Array<{ id: string; name: string; percent: number; calls: TowCallPay[]; pay: number; checks: PayrollCheck[] }>;
  checks: PayrollCheck[];
  totalPay: number;
  /** Cash handed out this week, including a standing amount such as Devin's $500. */
  totalCash: number;
  /** Pay that stays on a check after split cash is taken out. */
  totalCheck: number;
  /** Check pay plus cash pay. Addition-mode cash is on top of the wage total. */
  combinedPay: number;
};

export function calculateWeek(input: {
  settings: PayrollSettings;
  week: WeekState;
  hours: Record<string, { hours: number; source: "tekmetric" | "manual" | "missing" }>;
  priorRates: Record<string, number[]>;
  writerSales: Record<string, { amount: number; source: "tekmetric" | "manual" | "missing" }>;
  tows: TowCall[];
  today: string;
  /** Tenure is measured on this date. Defaults to today. Pass the week-ending day. */
  asOf?: string;
  managerLive?: { profitSales: number; partsOther: number; sublet: number; partsCost: number; feesCost: number; source: string } | null;
}): WeekPayroll {
  const { settings, week } = input;
  const checks: PayrollCheck[] = [];
  if (settings.tierRule !== "week_billed_hours") {
    checks.push({ code: "manual_entry", severity: "warning", message: `Tier rule “${settings.tierRule}” is stored but only “week_billed_hours” is used.` });
  }

  const techs: TechPayLine[] = settings.technicians.filter((plan) => plan.active).map((plan) => {
    const known = input.hours[plan.id];
    const billedHours = known?.hours ?? 0;
    const hoursSource = known?.source ?? "missing";
    const lineChecks: PayrollCheck[] = [];
    if (hoursSource === "missing" && plan.payStyle !== "fixed_weekly") {
      lineChecks.push({ code: "manual_entry", severity: "warning", employee: plan.name, message: `${plan.name} has no Tekmetric billed hours for this week. Enter them.` });
    }
    const baseHours = week.baseHourOverrides[plan.id] ?? billedHours;
    if (Math.abs(baseHours - billedHours) > 0.001) {
      lineChecks.push({ code: "hours_mismatch", severity: "error", employee: plan.name, message: `${plan.name} production uses ${billedHours} hours and the base uses ${baseHours}.` });
    }
    const earned = earnedTier(plan, billedHours);
    const pieces = piecesFor(plan.id, week.adjustments);
    const override = pieces.tierHours == null ? null : tierByHours(plan, pieces.tierHours);
    const selected = override ?? earned;
    const tierSource = override ? "override" as const : "earned" as const;
    const above = money(Math.max(0, billedHours * (selected.rate - earned.rate)));
    const paidAboveEarned = selected.rate > earned.rate + 1e-9;
    if (paidAboveEarned) {
      lineChecks.push({ code: "above_earned", severity: "warning", employee: plan.name, message: `${plan.name} is paid above the earned tier (${selected.rate} vs ${earned.rate}): ${above} more.` });
    }
    const packaged = plan.payStyle === "salary_hourly" || plan.payStyle === "fixed_weekly";
    const production = packaged
      ? plan.payStyle === "fixed_weekly" ? money(plan.fixedBilledLine || 0) : money(billedHours * (plan.straightRate || 0))
      : money(billedHours * selected.rate);
    const salaryPay = packaged ? money(plan.salaryAmount || 0) : 0;
    const nonWage = plan.payStyle === "fixed_weekly" ? money(plan.fixedReimbursement || 0) : 0;
    const qbBaseStyle = plan.qbBaseStyle === "weekly" ? "weekly" : "hourly";
    const hourlyRate = plan.baseHourlyRate || 0;
    const weeklyBase = plan.qbWeeklyBase || 0;
    let qbBasePay = 0;
    let qbBilledHoursLine: number | null = null;
    if (plan.payStyle === "salary_hourly") {
      qbBasePay = salaryPay;
      qbBilledHoursLine = production;
    } else if (plan.payStyle === "fixed_weekly") {
      qbBasePay = salaryPay;
      qbBilledHoursLine = production;
    } else if (qbBaseStyle === "hourly" && hourlyRate <= 0) {
      lineChecks.push({ code: "qb_base", severity: "warning", employee: plan.name, message: `${plan.name}: QB base rate not set.` });
    } else if (qbBaseStyle === "weekly") {
      qbBasePay = money(weeklyBase);
      const rawLine = money(production - qbBasePay);
      qbBilledHoursLine = plan.guaranteedBase ? money(Math.max(0, rawLine)) : rawLine;
      if (rawLine < 0 && !plan.guaranteedBase) {
        lineChecks.push({ code: "qb_line", severity: "warning", employee: plan.name, message: `${plan.name} QuickBooks billed-hours line is ${rawLine}. Tier total ${production} is under the weekly base ${qbBasePay}. Pay stays on the tier total.` });
      }
    } else {
      qbBasePay = money(billedHours * hourlyRate);
      qbBilledHoursLine = money(production - qbBasePay);
    }
    const base = packaged ? 0 : plan.baseKind === "fixed" ? money(plan.baseAmount) : plan.baseKind === "hourly" ? money(baseHours * plan.baseRate) : 0;
    const rawBonus = packaged ? 0 : money(production - base);
    const bonus = packaged ? 0 : plan.guaranteedBase ? money(Math.max(0, rawBonus)) : rawBonus;
    const pto = ptoRateFrom(input.priorRates[plan.id] ?? [], settings.ptoAverageWeeks);
    const planPtoRate = plan.payStyle === "salary_hourly" ? (plan.straightRate || 0) : plan.payStyle === "fixed_weekly" ? 0 : earned.rate;
    if (pieces.ptoHours > 0 && plan.payStyle !== "fixed_weekly" && !pto.complete) {
      lineChecks.push({
        code: "pto_history",
        severity: "warning",
        employee: plan.name,
        message: pto.used
          ? `${plan.name} PTO rate uses ${pto.used} weeks, not ${settings.ptoAverageWeeks}.`
          : plan.payStyle === "salary_hourly"
            ? `${plan.name} has no prior weeks. PTO uses the plan rate of ${planPtoRate}.`
            : `${plan.name} has no prior weeks. PTO uses this week's earned rate.`,
      });
    }
    const rateForPto = plan.payStyle === "fixed_weekly" ? 0 : (pto.used ? pto.rate : planPtoRate);
    const ptoPay = plan.payStyle === "fixed_weekly" ? 0 : money(pieces.ptoHours * rateForPto);
    const net = money(bonus + ptoPay + pieces.extraPay - pieces.cashAdvance - pieces.reimbursement);
    const wages = packaged ? money(salaryPay + production) : plan.guaranteedBase ? money(base + Math.max(0, rawBonus)) : production;
    const totalPay = money(wages + nonWage + ptoPay + pieces.extraPay - pieces.cashAdvance - pieces.reimbursement);
    if (totalPay < 0) {
      lineChecks.push({ code: "negative_pay", severity: "error", employee: plan.name, message: `${plan.name} pay is negative (${totalPay}).` });
    }
    const typedCash = week.cashPay && Object.prototype.hasOwnProperty.call(week.cashPay, plan.id) ? week.cashPay[plan.id] : null;
    const settled = settleCash({
      grossPay: totalPay,
      mode: plan.cashMode,
      defaultCashPay: plan.defaultCashPay,
      threshold: plan.cashNeededThreshold,
      override: typedCash,
      qbBasePay,
      qbBilledHoursLine,
    });
    qbBasePay = settled.qbBasePay;
    qbBilledHoursLine = settled.qbBilledHoursLine;
    if (settled.cashNeeded && settled.cashPay <= 0) {
      lineChecks.push({ code: "cash_needed", severity: "warning", employee: plan.name, message: `${plan.name} gross pay is over $${settled.threshold?.toLocaleString("en-US")}. Cash Needed. Type the cash amount. The check is what remains.` });
    }
    checks.push(...lineChecks);
    return {
      id: plan.id, name: plan.name, billedHours, hoursSource, baseHours,
      earnedTierHours: earned.hours, earnedRate: earned.rate,
      tierHours: selected.hours, rate: plan.payStyle === "salary_hourly" ? plan.straightRate : selected.rate, tierSource, tierNote: pieces.tierNote,
      paidAboveEarned, aboveEarnedDollars: above, production, base, baseKind: plan.baseKind,
      guaranteedBase: plan.guaranteedBase, bonus, ptoHours: pieces.ptoHours,
      ptoRate: rateForPto, ptoWeeks: pto.used, ptoComplete: pto.complete, ptoPay,
      cashAdvance: pieces.cashAdvance, reimbursement: pieces.reimbursement, extraPay: pieces.extraPay,
      net, totalPay, payTotal: settled.payTotal, cashPay: settled.cashPay, checkPay: settled.checkPay, cashNeeded: settled.cashNeeded, cashMode: settled.cashMode, cashNeededThreshold: settled.threshold,
      qbBaseStyle, baseHourlyRate: hourlyRate, salaryPay, nonWage, qbBasePay, qbBilledHoursLine, checks: lineChecks,
    };
  });

  const asOf = input.asOf || input.today;
  const writerPeople = settings.writers.people.map((person) => {
    const manual = week.writerSales[person.id];
    const live = input.writerSales[person.id];
    const inPool = person.inPool !== false;
    const sales = inPool ? (manual ?? live?.amount ?? 0) : 0;
    const salesSource = !inPool ? "manual" as const : manual != null ? "manual" as const : live?.source ?? "missing";
    const tenure = writerTenure(person, asOf);
    const baseSalary = week.writerBases?.[person.id] ?? person.baseSalary ?? 0;
    return { person, sales, salesSource, inPool, tenure, baseSalary };
  });
  const writerSalesTotal = money(writerPeople.reduce((sum, person) => sum + (person.inPool ? person.sales : 0), 0));
  const commission = money(writerSalesTotal * (settings.writers.commissionPercent / 100));
  const baseSalaries = money((week.writerBaseSalaries ?? settings.writers.baseSalaries) + writerPeople.reduce((sum, person) => sum + person.baseSalary, 0));
  const pool = money(commission - baseSalaries);
  const writerChecks: PayrollCheck[] = [];
  if (writerPeople.some((person) => person.inPool && person.salesSource === "missing")) {
    writerChecks.push({ code: "manual_entry", severity: "warning", message: "A writer's Posted sales were not in Tekmetric. Enter them." });
  }
  const people: WriterPayLine[] = writerPeople.map(({ person, sales, salesSource, inPool, tenure, baseSalary }) => ({
    id: person.id, name: person.name, sales: money(sales), salesSource, inPool,
    hireDate: person.hireDate || "", tenureYears: tenure.years, tenureSource: tenure.source, baseSalary: money(baseSalary),
    splitPercent: inPool ? tenure.percent : 0,
    share: pool < 0 || !inPool ? 0 : money(pool * (tenure.percent / 100)),
  }));
  const undistributed = pool < 0 ? 0 : money(pool - people.reduce((sum, person) => sum + person.share, 0));
  if (pool < 0) {
    writerChecks.push({ code: "negative_pay", severity: "error", message: `Writer leftover is ${pool}. Commission paid is $0. Nothing carries forward.` });
  } else if (undistributed > 0.001) {
    writerChecks.push({ code: "split", severity: "warning", message: `${money(undistributed)} of the writer leftover is not paid. A writer under 2 years gets 0% and a writer at 2–5 years gets 30%. The unpaid share is not given to anyone else.` });
  }
  checks.push(...writerChecks);

  const live = input.managerLive;
  const profitSales = week.manager.profitSales ?? live?.profitSales ?? 0;
  const partsFromLive = live && settings.manager.subtractPartsCost ? (live.partsCost || 0) : 0;
  const partsOther = week.manager.partsOther ?? partsFromLive;
  const sublet = week.manager.sublet ?? live?.sublet ?? 0;
  const profit = money(profitSales - partsOther - sublet);
  const bracket = settings.manager.brackets.find((item) => profit + 1e-9 >= item.min && (item.max == null || profit <= item.max + 1e-9));
  const bracketRate = bracket?.rate ?? 0;
  const managerChecks: PayrollCheck[] = [];
  if (!bracket) {
    managerChecks.push({ code: "no_bracket", severity: "warning", message: `Profit ${profit} does not fall in a manager bracket. Rate used is 0% until you set one.` });
  }
  if (week.manager.profitSales == null && !live) {
    managerChecks.push({ code: "manual_entry", severity: "warning", message: "Subtotal profit is not in the Tekmetric snapshot yet. Enter it, or wait for the shop reader to post End of Day." });
  }
  if (week.manager.profitSales == null && live?.source?.includes("total_minus_fees")) {
    managerChecks.push({ code: "profit_fallback", severity: "warning", message: "End of Day had no Subtotal row. Profit uses Total Profit $ minus the Fees row profit." });
  }
  const rate = week.manager.rateOverride ?? bracketRate;
  if (week.manager.rateOverride != null && Math.abs(week.manager.rateOverride - bracketRate) > 1e-9) {
    managerChecks.push({ code: "manager_rate", severity: "error", message: `Manager rate ${(rate * 100).toFixed(2)}% does not match the bracket ${(bracketRate * 100).toFixed(2)}%.` });
  }
  const managerPay = money(profit * rate);
  const managerSource = week.manager.profitSales != null ? "manual" : live ? live.source : "missing";
  if (managerPay < 0) managerChecks.push({ code: "negative_pay", severity: "error", message: `Manager pay is ${managerPay}.` });
  checks.push(...managerChecks);

  const drivers = settings.drivers.map((driver) => {
    const calls = input.tows.filter((call) => call.driverId === driver.id).map((call) => payTowCall(call, driver, settings));
    const driverChecks = calls.flatMap((call) => call.checks);
    return { id: driver.id, name: driver.name, percent: driver.commissionPercent, calls, pay: money(calls.reduce((sum, call) => sum + call.pay, 0)), checks: driverChecks };
  });

  checks.push(...drivers.flatMap((driver) => driver.checks));
  const totalPay = money(
    techs.reduce((sum, tech) => sum + tech.totalPay, 0)
    + people.reduce((sum, person) => sum + person.share, 0)
    + managerPay
    + drivers.reduce((sum, driver) => sum + driver.pay, 0),
  );
  const totalCash = money(techs.reduce((sum, tech) => sum + tech.cashPay, 0));
  const splitCash = money(techs.filter((tech) => tech.cashMode === "split").reduce((sum, tech) => sum + tech.cashPay, 0));
  const additionCash = money(techs.filter((tech) => tech.cashMode === "addition").reduce((sum, tech) => sum + tech.cashPay, 0));
  const totalCheck = money(totalPay - splitCash);
  const combinedPay = money(totalPay + additionCash);
  return {
    techs,
    writers: { sales: writerSalesTotal, commission, baseSalaries, pool, undistributed, people, checks: writerChecks },
    manager: { name: settings.manager.name, profitSales, partsOther, sublet, profit, bracketRate, rate, pay: managerPay, source: managerSource, partsCost: live?.partsCost ?? 0, checks: managerChecks },
    drivers,
    checks,
    totalPay,
    totalCash,
    totalCheck,
    combinedPay,
  };
}

export function sheetMissingChecks(input: {
  settings: PayrollSettings;
  weekStart: string;
  today: string;
  driversWithEntries: Set<string>;
}): PayrollCheck[] {
  const due = sheetDueDate(input.weekStart, input.settings.weekStartDay, input.settings.sheetDueDay);
  if (input.today < due) return [];
  return input.settings.drivers.filter((driver) => !input.driversWithEntries.has(driver.id)).map((driver) => ({
    code: "sheet_missing" as const,
    severity: "warning" as const,
    employee: driver.name,
    message: `${driver.name}'s on-call sheet was due ${due} and has no entries for the week of ${input.weekStart}.`,
  }));
}

export function weekCsv(payroll: WeekPayroll): string {
  const lines = ["section,name,detail,amount"];
  const cell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
  for (const tech of payroll.techs) {
    lines.push(["tech", tech.name, `${tech.billedHours} hrs @ ${tech.rate} tier ${tech.tierHours}`, tech.totalPay].map(cell).join(","));
    lines.push(["tech bonus", tech.name, "over base", tech.bonus].map(cell).join(","));
    lines.push(["tech pto", tech.name, `${tech.ptoHours} hrs @ ${tech.ptoRate}`, tech.ptoPay].map(cell).join(","));
  }
  for (const writer of payroll.writers.people) lines.push(["writer", writer.name, `${writer.splitPercent}%`, writer.share].map(cell).join(","));
  lines.push(["manager", payroll.manager.name, `${payroll.manager.profit} @ ${payroll.manager.rate}`, payroll.manager.pay].map(cell).join(","));
  for (const driver of payroll.drivers) lines.push(["driver", driver.name, `${driver.calls.length} entries`, driver.pay].map(cell).join(","));
  return lines.join("\n");
}
