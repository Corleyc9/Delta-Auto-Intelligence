import { collapseDailyRows, type DailySalesDay } from "./daily-sales.ts";
import {
  BREAK_EVEN_DAY,
  DAILY_SALES_TARGET,
  MONTHLY_OVERHEAD,
  gpPerHourBand,
  type GpPerHourBand,
} from "./goals.ts";

export type RollupPerson = {
  name: string;
  gpPerHour: number | null;
  band: GpPerHourBand;
  hours: number | null;
  grossProfit: number | null;
  tickets: number;
};

export type CalendarDay = {
  date: string;
  dayNumber: number;
  status: "stored" | "missing" | "upcoming";
  sales: number | null;
  grossProfit: number | null;
  isMarker: boolean;
  isToday: boolean;
};

export type WeeklyRollupModel = {
  shop: {
    weekLabel: string | null;
    sales: number | null;
    grossProfit: number | null;
    hoursSold: number | null;
    gpPerHour: number | null;
    band: GpPerHourBand;
  };
  writers: {
    weekLabel: string | null;
    sameWeekAsShop: boolean;
    available: boolean;
    note: string;
    people: RollupPerson[];
    incompleteTickets: number;
  };
  techs: {
    hoursAvailable: boolean;
    note: string;
    people: RollupPerson[];
    sharedTickets: number;
    unnamedTickets: number;
  };
  daily: {
    target: number;
    today: string;
    todaySales: number | null;
    todayGrossProfit: number | null;
    days: Array<DailySalesDay & { versusTarget: number; met: boolean }>;
    note: string;
  };
  breakEven: {
    overhead: number;
    markerDay: number;
    calendarDay: number;
    storedGrossProfit: number | null;
    storedDays: number;
    missingDays: number;
    progress: number | null;
    storedCoversOverhead: boolean;
    confirmed: boolean;
    /** Overhead × min(calendar day, marker) / marker. The ramp stops on the marker day. */
    pace: number;
    paceDay: number;
    paceStatus: "ahead" | "behind" | "even" | null;
    note: string;
    calendar: CalendarDay[];
  };
};

type GoalTicket = {
  serviceWriter?: string;
  technicians?: string[];
  grossProfit?: number;
  hoursSold?: number;
};

type TechHours = { name: string; billedHours: number };

function rate(grossProfit: number, hours: number): number | null {
  if (!(hours > 0) || !Number.isFinite(grossProfit)) return null;
  return grossProfit / hours;
}

function personFromBucket(
  name: string,
  grossProfit: number | null,
  hours: number | null,
  tickets: number,
  hoursAreGpHours: boolean,
): RollupPerson {
  const gpPerHour = hoursAreGpHours && grossProfit != null && hours != null ? rate(grossProfit, hours) : null;
  return {
    name,
    gpPerHour,
    band: gpPerHourBand(gpPerHour, { zeroIsMissing: false }),
    hours,
    grossProfit,
    tickets,
  };
}

function monthDates(today: string, throughDay: number): string[] {
  const [year, month] = today.split("-");
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const count = Math.min(Math.max(throughDay, 1), last);
  const dates: string[] = [];
  for (let day = 1; day <= count; day += 1) {
    dates.push(`${year}-${month}-${String(day).padStart(2, "0")}`);
  }
  return dates;
}

export function buildWeeklyRollup(input: {
  weekStart: string | null;
  weekEnd: string | null;
  shopSales: number | null;
  shopGrossProfit: number | null;
  shopHoursSold: number | null;
  technicians: TechHours[] | null;
  goalMiss: { startDate: string; endDate: string; tickets: GoalTicket[] } | null;
  dailyDays: DailySalesDay[];
  todaySnapshot?: DailySalesDay | null;
  today: string;
}): WeeklyRollupModel {
  const shopHours = input.shopHoursSold != null && input.shopHoursSold > 0 ? input.shopHoursSold : null;
  const shopGp = input.shopGrossProfit;
  const shopRate = shopHours != null && shopGp != null ? shopGp / shopHours : null;
  const weekLabel = input.weekStart && input.weekEnd ? `${input.weekStart} – ${input.weekEnd}` : null;

  const goal = input.goalMiss;
  const goalLabel = goal ? `${goal.startDate} – ${goal.endDate}` : null;
  const sameWeek = Boolean(
    goal && input.weekStart && input.weekEnd && goal.startDate === input.weekStart && goal.endDate === input.weekEnd,
  );

  const writerBuckets = new Map<string, { name: string; grossProfit: number; hours: number; tickets: number }>();
  let incompleteTickets = 0;
  if (goal) {
    for (const ticket of goal.tickets) {
      const hours = Number(ticket.hoursSold) || 0;
      const grossProfit = Number(ticket.grossProfit);
      if (!(hours > 0) || !Number.isFinite(grossProfit)) {
        incompleteTickets += 1;
        continue;
      }
      const name = String(ticket.serviceWriter || "Unassigned").trim() || "Unassigned";
      const key = name.toLowerCase();
      const bucket = writerBuckets.get(key) ?? { name, grossProfit: 0, hours: 0, tickets: 0 };
      bucket.grossProfit += grossProfit;
      bucket.hours += hours;
      bucket.tickets += 1;
      writerBuckets.set(key, bucket);
    }
  }
  const writers = [...writerBuckets.values()]
    .map((bucket) => personFromBucket(bucket.name, bucket.grossProfit, bucket.hours, bucket.tickets, true))
    .sort((a, b) => a.name.localeCompare(b.name));

  const writerNote = !goal
    ? "Writer GP/hr and posted hours are unavailable. Goal Miss has not stored posted repair orders."
    : sameWeek
      ? "Posted hours are Goal Miss hours sold on that writer's repair orders. The Service Writer report does not include billed hours, so nothing else is added."
      : `Writer GP/hr uses the Goal Miss week ${goalLabel}. Technician billed hours use${weekLabel ? ` the End of Day week ${weekLabel}` : " the latest End of Day week"}. The two weeks are not combined.`;

  const techBuckets = new Map<string, { name: string; grossProfit: number; hours: number; tickets: number }>();
  let sharedTickets = 0;
  let unnamedTickets = 0;
  if (goal) {
    for (const ticket of goal.tickets) {
      const hours = Number(ticket.hoursSold) || 0;
      const grossProfit = Number(ticket.grossProfit);
      if (!(hours > 0) || !Number.isFinite(grossProfit)) continue;
      const names = (ticket.technicians ?? []).map((name) => String(name).trim()).filter(Boolean);
      if (names.length !== 1) {
        if (names.length > 1) sharedTickets += 1;
        else unnamedTickets += 1;
        continue;
      }
      const name = names[0];
      const key = name.toLowerCase();
      const bucket = techBuckets.get(key) ?? { name, grossProfit: 0, hours: 0, tickets: 0 };
      bucket.grossProfit += grossProfit;
      bucket.hours += hours;
      bucket.tickets += 1;
      techBuckets.set(key, bucket);
    }
  }

  const techPeople: RollupPerson[] = [];
  const seenTechs = new Set<string>();
  if (input.technicians) {
    for (const tech of input.technicians) {
      const name = tech.name.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      seenTechs.add(key);
      const bucket = techBuckets.get(key);
      const row = personFromBucket(
        name,
        bucket ? bucket.grossProfit : null,
        Number(tech.billedHours) || 0,
        bucket?.tickets ?? 0,
        false,
      );
      if (bucket) {
        row.gpPerHour = rate(bucket.grossProfit, bucket.hours);
        row.band = gpPerHourBand(row.gpPerHour, { zeroIsMissing: false });
        row.grossProfit = bucket.grossProfit;
      }
      techPeople.push(row);
    }
  }
  for (const [key, bucket] of techBuckets) {
    if (seenTechs.has(key)) continue;
    const row = personFromBucket(bucket.name, bucket.grossProfit, null, bucket.tickets, false);
    row.gpPerHour = rate(bucket.grossProfit, bucket.hours);
    row.band = gpPerHourBand(row.gpPerHour, { zeroIsMissing: false });
    techPeople.push(row);
  }
  techPeople.sort((a, b) => a.name.localeCompare(b.name));

  const techGpNote = !goal
    ? "Tech GP/hr is unavailable until Goal Miss stores posted repair orders."
    : sharedTickets || unnamedTickets
      ? `${unnamedTickets} posted RO${unnamedTickets === 1 ? "" : "s"} have no technician name, and ${sharedTickets} list more than one. That gross profit is not split across techs.`
      : "Tech GP/hr uses posted repair orders that name exactly one technician.";
  const techNote = input.technicians
    ? `Billed hours are the Technician Hours report. ${techGpNote} Names are matched only when the spelling is the same.`
    : `Technician billed hours are unavailable. The End of Day sync has not stored a Technician Hours report. ${techGpNote}`;

  const days = collapseDailyRows(input.dailyDays.map((day) => ({
    start_date: day.date,
    total_sales: day.sales,
    gross_profit: day.grossProfit,
  })));
  if (
    input.todaySnapshot
    && input.todaySnapshot.date === input.today
    && !days.some((day) => day.date === input.todaySnapshot?.date)
  ) {
    days.push(input.todaySnapshot);
    days.sort((a, b) => a.date.localeCompare(b.date));
  }
  const dailyDays = days.map((day) => ({
    ...day,
    versusTarget: day.sales - DAILY_SALES_TARGET,
    met: day.sales >= DAILY_SALES_TARGET,
  }));
  const todayRow = dailyDays.find((day) => day.date === input.today) ?? null;

  const calendarDay = Number(input.today.slice(8, 10)) || 1;
  const through = Math.max(calendarDay, BREAK_EVEN_DAY);
  const byDate = new Map(dailyDays.map((day) => [day.date, day]));
  const calendar = monthDates(input.today, through).map((date) => {
    const dayNumber = Number(date.slice(8, 10));
    const stored = byDate.get(date);
    const status: CalendarDay["status"] = dayNumber > calendarDay ? "upcoming" : stored ? "stored" : "missing";
    return {
      date,
      dayNumber,
      status,
      sales: stored?.sales ?? null,
      grossProfit: stored?.grossProfit ?? null,
      isMarker: dayNumber === BREAK_EVEN_DAY,
      isToday: date === input.today,
    };
  });
  const missingDays = calendar.filter((day) => day.status === "missing").length;
  const stored = calendar.filter((day) => day.status === "stored");
  const storedGrossProfit = stored.length
    ? stored.reduce((sum, day) => sum + (day.grossProfit ?? 0), 0)
    : null;
  const storedCoversOverhead = storedGrossProfit != null && storedGrossProfit >= MONTHLY_OVERHEAD;
  const confirmed = storedCoversOverhead && missingDays === 0;
  const paceDay = Math.min(calendarDay, BREAK_EVEN_DAY);
  const pace = MONTHLY_OVERHEAD * paceDay / BREAK_EVEN_DAY;
  const paceStatus = storedGrossProfit == null
    ? null
    : storedGrossProfit > pace
      ? "ahead"
      : storedGrossProfit < pace
        ? "behind"
        : "even";
  const breakEvenNote = storedGrossProfit == null
    ? `Break-even progress is unavailable. No daily End of Day gross profit is stored this month. The marker stays on calendar day ${BREAK_EVEN_DAY}.`
    : missingDays
      ? `Stored gross profit is from ${stored.length} day${stored.length === 1 ? "" : "s"} only. ${missingDays} day${missingDays === 1 ? "" : "s"} through today have no snapshot and are not estimated.`
      : "Every day from the 1st through today has a stored End of Day snapshot.";

  return {
    shop: {
      weekLabel,
      sales: input.shopSales,
      grossProfit: shopGp,
      hoursSold: input.shopHoursSold,
      gpPerHour: shopRate,
      band: gpPerHourBand(shopRate, { zeroIsMissing: false }),
    },
    writers: {
      weekLabel: goalLabel,
      sameWeekAsShop: sameWeek,
      available: Boolean(goal),
      note: writerNote,
      people: writers,
      incompleteTickets,
    },
    techs: {
      hoursAvailable: Boolean(input.technicians),
      note: techNote,
      people: techPeople,
      sharedTickets,
      unnamedTickets,
    },
    daily: {
      target: DAILY_SALES_TARGET,
      today: input.today,
      todaySales: todayRow?.sales ?? null,
      todayGrossProfit: todayRow?.grossProfit ?? null,
      days: dailyDays,
      note: dailyDays.length
        ? "Each figure is the latest stored End of Day snapshot for that date. Days that were not synced are omitted."
        : "Daily sales are unavailable. No End of Day day snapshot is stored for this month.",
    },
    breakEven: {
      overhead: MONTHLY_OVERHEAD,
      markerDay: BREAK_EVEN_DAY,
      calendarDay,
      storedGrossProfit,
      storedDays: stored.length,
      missingDays,
      progress: storedGrossProfit == null ? null : storedGrossProfit / MONTHLY_OVERHEAD,
      storedCoversOverhead,
      confirmed,
      pace,
      paceDay,
      paceStatus,
      note: breakEvenNote,
      calendar,
    },
  };
}
