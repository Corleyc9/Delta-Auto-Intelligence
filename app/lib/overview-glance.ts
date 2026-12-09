import { money, moneyExact } from "./format.ts";
import {
  DAILY_SALES_TARGET,
  GP_PER_HOUR_GOAL,
  GP_PER_HOUR_MINIMUM,
  WEEKLY_SALES_GOAL,
  gpPerHourBand,
} from "./goals.ts";
import type { Range } from "./types.ts";
import type { WeeklyRollupModel } from "./weekly-rollup.ts";

/** ROs in the verify queue whose graded estimate GP/hr is under the shared minimum. Unknown GP is not low. */
export function lowGpBeforeSend(
  queue: Array<{ roNumber: string; gradedGpPerHour?: number | null }>,
  audits: Array<{ roNumber: string; grossProfitPerHour?: number | null }>,
): number {
  return queue.filter((item) => {
    if ("gradedGpPerHour" in item) return gpPerHourBand(item.gradedGpPerHour) === "low";
    const audit = audits.find((entry) => entry.roNumber === item.roNumber);
    return gpPerHourBand(audit?.grossProfitPerHour) === "low";
  }).length;
}

export type BreakEvenGlance = {
  amount: number | null;
  overhead: number;
  calendarDay: number;
  markerDay: number;
  progress: number | null;
  /** True only once today is on or past the marker and stored gross profit still does not cover overhead. */
  attention: boolean;
  dayNote: string;
  missingNote: string | null;
  statusNote: string;
};

export function breakEvenGlance(breakEven: WeeklyRollupModel["breakEven"]): BreakEvenGlance {
  const attention = breakEven.calendarDay >= breakEven.markerDay
    && breakEven.storedGrossProfit != null
    && !breakEven.storedCoversOverhead;
  let statusNote = "Still before the marker.";
  if (breakEven.storedGrossProfit == null) statusNote = "No stored daily gross profit yet.";
  else if (breakEven.confirmed) statusNote = "Stored gross profit covers overhead.";
  else if (breakEven.storedCoversOverhead) statusNote = "Stored days meet the overhead figure. Missing days are still blank.";
  else if (attention) statusNote = "Past the marker, and overhead is not covered.";
  const missingNote = breakEven.storedGrossProfit == null
    ? null
    : breakEven.missingDays
      ? `${breakEven.storedDays} stored day${breakEven.storedDays === 1 ? "" : "s"}. ${breakEven.missingDays} missing, not estimated.`
      : "Every day through today is stored.";
  return {
    amount: breakEven.storedGrossProfit,
    overhead: breakEven.overhead,
    calendarDay: breakEven.calendarDay,
    markerDay: breakEven.markerDay,
    progress: breakEven.progress,
    attention,
    dayNote: `Day ${breakEven.calendarDay}. Marker is day ${breakEven.markerDay}.`,
    missingNote,
    statusNote,
  };
}

export type SalesGlance = {
  label: string;
  amount: number | null;
  target: number;
  gap: number;
  attention: boolean;
  note: string;
};

/**
 * Today uses the $3,000 End of Day target. This week and last week use the $60,000 week.
 * A projection is the headline only while fewer than five weekdays of the shop week have elapsed.
 */
export function salesPaceGlance(input: {
  range: Range;
  todaySales: number | null;
  dailyTarget?: number;
  weekSales: number | null;
  weeklyGoal?: number;
  projectedWeekly: number | null;
  elapsedBusinessDays: number | null;
}): SalesGlance {
  const dailyTarget = input.dailyTarget ?? DAILY_SALES_TARGET;
  const weeklyGoal = input.weeklyGoal ?? WEEKLY_SALES_GOAL;
  if (input.range === "Today") {
    if (input.todaySales == null) {
      return {
        label: "Today's sales",
        amount: null,
        target: dailyTarget,
        gap: 0,
        attention: false,
        note: "Today's End of Day snapshot is not stored.",
      };
    }
    const gap = Math.max(dailyTarget - input.todaySales, 0);
    return {
      label: "Today's sales",
      amount: input.todaySales,
      target: dailyTarget,
      gap,
      attention: gap > 0,
      note: gap > 0
        ? `${money.format(gap)} under ${money.format(dailyTarget)} today.`
        : `At the ${money.format(dailyTarget)} daily target.`,
    };
  }
  const closed = input.range === "Last week"
    || (input.elapsedBusinessDays != null && input.elapsedBusinessDays >= 5);
  const projected = !closed && input.projectedWeekly != null && input.projectedWeekly > 0;
  const amount = projected ? input.projectedWeekly : input.weekSales;
  const label = input.range === "Last week" ? "Last week's sales" : projected ? "Week sales pace" : "Week sales";
  if (amount == null) {
    return {
      label,
      amount: null,
      target: weeklyGoal,
      gap: 0,
      attention: false,
      note: input.range === "Last week"
        ? "Last week's End of Day snapshot is not stored."
        : "This week's End of Day snapshot is not stored.",
    };
  }
  const gap = Math.max(weeklyGoal - amount, 0);
  const targetText = money.format(weeklyGoal);
  let note: string;
  if (projected && input.weekSales != null) {
    const sold = `${money.format(input.weekSales)} sold so far.`;
    note = gap > 0
      ? `${sold} Projected ${money.format(gap)} under ${targetText}.`
      : `${sold} Projected to reach ${targetText}.`;
  } else if (gap > 0) {
    note = `${money.format(gap)} under ${targetText}.`;
  } else {
    note = `At the ${targetText} week.`;
  }
  return { label, amount, target: weeklyGoal, gap, attention: gap > 0, note };
}

export type ShopGpGlance = {
  amountLabel: string;
  note: string;
  attention: boolean;
  urgent: boolean;
};

/** This week's shop GP/hr. Color is for under $150 (urgent) and under $190 (attention). At the goal stays plain. */
export function shopGpGlance(rate: number | null | undefined): ShopGpGlance {
  const band = gpPerHourBand(rate, { zeroIsMissing: false });
  if (band === "unavailable" || rate == null) {
    return {
      amountLabel: "—",
      note: "This week's snapshot has no hours sold.",
      attention: false,
      urgent: false,
    };
  }
  const amountLabel = moneyExact.format(rate);
  if (band === "low") {
    return { amountLabel, note: `Under ${money.format(GP_PER_HOUR_MINIMUM)}.`, attention: true, urgent: true };
  }
  if (band === "caution") {
    return { amountLabel, note: `Under the ${money.format(GP_PER_HOUR_GOAL)} goal.`, attention: true, urgent: false };
  }
  return { amountLabel, note: `At the ${money.format(GP_PER_HOUR_GOAL)} goal.`, attention: false, urgent: false };
}
