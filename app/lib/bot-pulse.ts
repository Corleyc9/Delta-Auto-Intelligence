import { previousBusinessDay } from "./calendar.ts";
import { MONTH_DAILY_SNAPSHOT_SQL, collapseDailyRows, type DailySalesDay } from "./daily-sales.ts";
import {
  DAILY_SALES_TARGET,
  gpPerHourBand,
  type GpPerHourBand,
} from "./goals.ts";
import { hoursSoldFromStored, RECENT_SHOP_SNAPSHOTS_SQL, selectStoredSnapshot, type StoredSnapshot } from "./snapshot-read.ts";
import { loadVerificationRecords } from "./verification-records.ts";
import { readNotGradedBefore } from "./verify-cleanup.ts";
import {
  gradeNoteFor,
  parseBoardOrders,
  selectVerifyQueue,
  type VerifyQueueReason,
} from "./verify-queue.ts";
import { buildWeeklyRollup, type WeeklyRollupModel } from "./weekly-rollup.ts";
import type { VerificationRecord } from "./types.ts";

export type PublicGpBand = "low" | "caution" | "good" | "not read";

export function publicGpBand(band: GpPerHourBand): PublicGpBand {
  return band === "unavailable" ? "not read" : band;
}

export type BotPulseDb = {
  prepare(sql: string): {
    bind(...params: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
    all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
  };
};

/** Latest End of Day hours for each calendar day. Same newest-row rule as the daily sales query. */
export const MONTH_DAILY_HOURS_SQL = `
SELECT s.start_date, s.technicians_json, s.captured_at
FROM shop_snapshots s
INNER JOIN (
  SELECT start_date, MAX(captured_at) AS captured_at
  FROM shop_snapshots
  WHERE start_date = end_date
    AND start_date >= ?
    AND start_date <= ?
  GROUP BY start_date
) latest
  ON s.start_date = latest.start_date
 AND s.captured_at = latest.captured_at
ORDER BY s.start_date ASC, s.id DESC
`;

const TICKET_AUDIT_SQL = `
  SELECT audits_json FROM ticket_audit_snapshots
  ORDER BY captured_at DESC, id DESC LIMIT 1
`;

const JOB_BOARD_SQL = `
  SELECT repair_orders_json FROM job_board_snapshots
  WHERE repair_orders_json <> '[]'
  ORDER BY captured_at DESC, id DESC LIMIT 1
`;

export type BotVerifyItem = {
  roNumber: string;
  customer: string;
  vehicle: string;
  writer: string;
  estimateTotal: number;
  gpPerHour: number | null;
  band: PublicGpBand;
  enteredQueueAt: string | null;
  reason: VerifyQueueReason;
  gradeNote: string | null;
};

export type BotPulse = {
  asOf: string;
  verifyQueue: BotVerifyItem[];
  breakEven: {
    grossProfit: number | null;
    overhead: number;
    percentCovered: number | null;
    remaining: number | null;
    markerDay: number;
    calendarDay: number;
    pace: number;
    paceDay: number;
    paceStatus: "ahead" | "behind" | "even" | null;
    storedDays: number;
    missingDays: number;
    reason: string | null;
  };
  lastBusinessDay: {
    date: string;
    sales: number | null;
    grossProfit: number | null;
    dailyTarget: number;
    versusTarget: number | null;
    met: boolean | null;
    reason: string | null;
  };
  shopGpPerHour: {
    weekToDate: ShopGp;
    monthToDate: ShopGp;
  };
};

type ShopGp = {
  value: number | null;
  band: PublicGpBand;
  grossProfit: number | null;
  hoursSold: number | null;
  weekLabel?: string | null;
  reason: string | null;
};

export type BotPulseInput = {
  today: string;
  week: { start: string; end: string };
  records: VerificationRecord[];
  audits: Array<{ roNumber?: string; grossProfitPerHour?: number | null }>;
  auditsReadable: boolean;
  boardOrders: Array<{ roNumber?: string; label?: string }>;
  weeklySnapshot: StoredSnapshot | null;
  dailySnapshot: StoredSnapshot | null;
  dailyDays: DailySalesDay[];
  hoursByDate: Array<{ date: string; hoursSold: number | null }>;
  lastBusinessDaySnapshot: DailySalesDay | null;
  notGradedBefore?: string | null;
};

function reasonJoin(parts: Array<string | null | undefined>): string | null {
  const text = parts.filter((part): part is string => Boolean(part)).join(" ");
  return text || null;
}

function verifyItem(record: VerificationRecord & { queueReason: VerifyQueueReason; gradedGpPerHour: number | null }): BotVerifyItem {
  const entered = String(record.diagnosedAt || "").trim();
  const gpPerHour = record.gradedGpPerHour;
  const band: PublicGpBand = gpPerHour == null ? "not read" : publicGpBand(gpPerHourBand(gpPerHour));
  return {
    roNumber: record.roNumber,
    customer: record.customer,
    vehicle: record.vehicle,
    writer: record.serviceWriter,
    estimateTotal: Number(record.amount) || 0,
    gpPerHour,
    band,
    enteredQueueAt: entered || null,
    reason: record.queueReason,
    gradeNote: gradeNoteFor(record.queueReason, gpPerHour),
  };
}

function weekShop(model: WeeklyRollupModel, weeklyValid: boolean): ShopGp {
  if (!weeklyValid) {
    return {
      value: null,
      band: "not read",
      grossProfit: null,
      hoursSold: null,
      weekLabel: null,
      reason: "No End of Day snapshot is stored for this Wednesday–Tuesday week.",
    };
  }
  if (model.shop.gpPerHour == null) {
    return {
      value: null,
      band: "not read",
      grossProfit: model.shop.grossProfit,
      hoursSold: model.shop.hoursSold,
      weekLabel: model.shop.weekLabel,
      reason: "Shop GP/hr is unavailable. The weekly End of Day snapshot has no hours sold.",
    };
  }
  return {
    value: model.shop.gpPerHour,
    band: publicGpBand(model.shop.band),
    grossProfit: model.shop.grossProfit,
    hoursSold: model.shop.hoursSold,
    weekLabel: model.shop.weekLabel,
    reason: null,
  };
}

function monthShop(model: WeeklyRollupModel, hoursByDate: Map<string, number | null>): ShopGp {
  const stored = model.breakEven.calendar.filter((day) => day.status === "stored");
  if (!stored.length || model.breakEven.storedGrossProfit == null) {
    return {
      value: null,
      band: "not read",
      grossProfit: null,
      hoursSold: null,
      reason: "No daily End of Day snapshot is stored this month, so month-to-date GP/hr is not computed.",
    };
  }
  const missingHours = stored.filter((day) => {
    const hours = hoursByDate.get(day.date);
    return !(typeof hours === "number" && hours > 0);
  });
  if (missingHours.length) {
    const noun = missingHours.length === 1 ? "day has" : "days have";
    return {
      value: null,
      band: "not read",
      grossProfit: model.breakEven.storedGrossProfit,
      hoursSold: null,
      reason: `${missingHours.length} stored ${noun} no hours sold, so month-to-date GP/hr is not computed.`,
    };
  }
  const hoursSold = stored.reduce((sum, day) => sum + (hoursByDate.get(day.date) as number), 0);
  const grossProfit = stored.reduce((sum, day) => sum + (day.grossProfit ?? 0), 0);
  const value = grossProfit / hoursSold;
  return {
    value,
    band: publicGpBand(gpPerHourBand(value, { zeroIsMissing: false })),
    grossProfit,
    hoursSold,
    reason: model.breakEven.missingDays ? model.breakEven.note : null,
  };
}

export function buildBotPulse(input: BotPulseInput): BotPulse {
  const weeklyValid = Boolean(
    input.weeklySnapshot
    && input.weeklySnapshot.startDate === input.week.start
    && input.weeklySnapshot.endDate === input.week.end,
  );
  const todaySnapshot = input.dailySnapshot
    && input.dailySnapshot.startDate === input.today
    && input.dailySnapshot.endDate === input.today
    ? { date: input.today, sales: input.dailySnapshot.totalSales, grossProfit: input.dailySnapshot.grossProfit }
    : null;
  const model = buildWeeklyRollup({
    weekStart: weeklyValid ? input.weeklySnapshot!.startDate : null,
    weekEnd: weeklyValid ? input.weeklySnapshot!.endDate : null,
    shopSales: weeklyValid ? input.weeklySnapshot!.totalSales : null,
    shopGrossProfit: weeklyValid ? input.weeklySnapshot!.grossProfit : null,
    shopHoursSold: weeklyValid ? input.weeklySnapshot!.hoursSold : null,
    technicians: null,
    goalMiss: null,
    dailyDays: input.dailyDays,
    todaySnapshot,
    today: input.today,
  });

  const hoursByDate = new Map(input.hoursByDate.map((day) => [day.date, day.hoursSold]));
  if (todaySnapshot && input.dailySnapshot && !hoursByDate.has(input.today)) {
    const hours = input.dailySnapshot.hoursSold;
    hoursByDate.set(input.today, typeof hours === "number" && Number.isFinite(hours) ? hours : null);
  }

  const grossProfit = model.breakEven.storedGrossProfit;
  const paceNote = model.breakEven.calendarDay > model.breakEven.markerDay
    ? `Pace is overhead through day ${model.breakEven.markerDay}. Today is day ${model.breakEven.calendarDay}, so the pace stays at the overhead instead of growing.`
    : null;
  const gapNote = grossProfit == null || model.breakEven.missingDays > 0 ? model.breakEven.note : null;

  const lastDate = previousBusinessDay(input.today);
  const lastRow = input.lastBusinessDaySnapshot?.date === lastDate ? input.lastBusinessDaySnapshot : null;
  const sales = lastRow ? lastRow.sales : null;
  const lastGp = lastRow ? lastRow.grossProfit : null;

  return {
    asOf: input.today,
    verifyQueue: selectVerifyQueue(
      input.records,
      input.auditsReadable ? input.audits : [],
      input.boardOrders ?? [],
      input.notGradedBefore,
    ).map((record) => verifyItem(record)),
    breakEven: {
      grossProfit,
      overhead: model.breakEven.overhead,
      percentCovered: grossProfit == null ? null : (grossProfit / model.breakEven.overhead) * 100,
      remaining: grossProfit == null ? null : Math.max(model.breakEven.overhead - grossProfit, 0),
      markerDay: model.breakEven.markerDay,
      calendarDay: model.breakEven.calendarDay,
      pace: model.breakEven.pace,
      paceDay: model.breakEven.paceDay,
      paceStatus: model.breakEven.paceStatus,
      storedDays: model.breakEven.storedDays,
      missingDays: model.breakEven.missingDays,
      reason: reasonJoin([gapNote, paceNote]),
    },
    lastBusinessDay: {
      date: lastDate,
      sales,
      grossProfit: lastGp,
      dailyTarget: DAILY_SALES_TARGET,
      versusTarget: sales == null ? null : sales - DAILY_SALES_TARGET,
      met: sales == null ? null : sales >= DAILY_SALES_TARGET,
      reason: lastRow ? null : `No End of Day snapshot is stored for ${lastDate}.`,
    },
    shopGpPerHour: {
      weekToDate: weekShop(model, weeklyValid),
      monthToDate: monthShop(model, hoursByDate),
    },
  };
}

function readAudits(raw: unknown): { audits: BotPulseInput["audits"]; readable: boolean } {
  if (raw == null) return { audits: [], readable: true };
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return { audits: [], readable: false };
    return { audits: parsed, readable: true };
  } catch {
    return { audits: [], readable: false };
  }
}

function hoursRows(rows: Array<Record<string, unknown>>) {
  const seen = new Set<string>();
  const days: Array<{ date: string; hoursSold: number | null }> = [];
  for (const row of rows) {
    const date = String(row.start_date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date)) continue;
    seen.add(date);
    days.push({ date, hoursSold: hoursSoldFromStored(String(row.technicians_json ?? "")) });
  }
  return days;
}

/** Read the stored rows the dashboard already shows. Selects only. */
export async function loadBotPulse(db: BotPulseDb, today: string, monthStart: string): Promise<Omit<BotPulseInput, "today" | "week">> {
  const lastDate = previousBusinessDay(today);
  const [records, auditRow, boardRow, recent, daily, hours, lastBusiness, notGradedBefore] = await Promise.all([
    loadVerificationRecords(db),
    db.prepare(TICKET_AUDIT_SQL).first<{ audits_json?: string }>(),
    db.prepare(JOB_BOARD_SQL).first<{ repair_orders_json?: string }>(),
    db.prepare(RECENT_SHOP_SNAPSHOTS_SQL).all<Record<string, unknown>>(),
    db.prepare(MONTH_DAILY_SNAPSHOT_SQL).bind(monthStart, today).all<Record<string, unknown>>(),
    db.prepare(MONTH_DAILY_HOURS_SQL).bind(monthStart, today).all<Record<string, unknown>>(),
    db.prepare(MONTH_DAILY_SNAPSHOT_SQL).bind(lastDate, lastDate).all<Record<string, unknown>>(),
    readNotGradedBefore(db),
  ]);
  const audits = readAudits(auditRow?.audits_json);
  const recentRows = recent.results ?? [];
  const lastDays = collapseDailyRows(lastBusiness.results ?? []);
  return {
    records,
    audits: audits.audits,
    auditsReadable: audits.readable,
    boardOrders: parseBoardOrders(boardRow?.repair_orders_json),
    weeklySnapshot: selectStoredSnapshot(recentRows, "weekly"),
    dailySnapshot: selectStoredSnapshot(recentRows, "daily"),
    dailyDays: collapseDailyRows(daily.results ?? []),
    hoursByDate: hoursRows(hours.results ?? []),
    lastBusinessDaySnapshot: lastDays[0] ?? null,
    notGradedBefore,
  };
}
