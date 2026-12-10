import { earnedTier, money, parseLadder } from "./engine.ts";

export type HistoryTechWeek = {
  sheet: string;
  week: string;
  hours: number | null;
  hoursText: string;
  paidTier: number | null;
  paidRate: number | null;
  ladder: string;
  production: number | null;
  base: number | null;
  bonus: number | null;
  notes: string;
};

export type HistoryTowWeek = {
  week: string;
  driver: string;
  entries: number[];
  entriesSum: number | null;
  night: number | null;
  weekday: number | null;
  totalText: string;
  recomputed: number | null;
  flags: string;
  notes: string;
};

const SHEET_NAMES: Record<string, string> = {
  Williams: "Stacy Williams",
  Nelson: "Andrew Nelson",
  Cook: "Cook",
  "B Corley": "Beau Corley",
  "M.  Butler": "Mario Butler",
  "M. Butler": "Mario Butler",
  Corley: "Corley",
};

export type OverpayWeek = {
  sheet: string;
  name: string;
  week: string;
  hours: number;
  paidRate: number;
  earnedRate: number;
  earnedTier: number;
  dollars: number;
};

/** Recompute each sheet week at the tier the hours earned. Positive dollars were paid above that tier. */
export function overpaymentReport(weeks: HistoryTechWeek[]): Array<{ sheet: string; name: string; total: number; weeks: OverpayWeek[] }> {
  const grouped = new Map<string, OverpayWeek[]>();
  for (const week of weeks) {
    if (!week.week || week.hours == null || week.paidRate == null) continue;
    const ladder = parseLadder(week.ladder);
    if (!ladder.length) continue;
    const earned = earnedTier({ payStyle: "ladder", straightRate: 0, tiers: ladder }, week.hours);
    const dollars = money(week.hours * (week.paidRate - earned.rate));
    if (dollars <= 0.009) continue;
    const row: OverpayWeek = {
      sheet: week.sheet,
      name: SHEET_NAMES[week.sheet] ?? week.sheet,
      week: week.week,
      hours: week.hours,
      paidRate: week.paidRate,
      earnedRate: earned.rate,
      earnedTier: earned.hours,
      dollars,
    };
    grouped.set(week.sheet, [...(grouped.get(week.sheet) ?? []), row]);
  }
  return [...grouped.entries()].map(([sheet, rows]) => ({
    sheet,
    name: SHEET_NAMES[sheet] ?? sheet,
    total: money(rows.reduce((sum, row) => sum + row.dollars, 0)),
    weeks: rows,
  }));
}

function roundDollarTicket(amount: number, rate: number): boolean {
  const guess = amount / rate;
  const start = Math.max(0, Math.round((guess - 1) * 100));
  const end = Math.round((guess + 1) * 100);
  for (let cents = start; cents <= end; cents += 1) {
    const ticket = cents / 100;
    if (Math.abs(ticket * 2 - Math.round(ticket * 2)) > 1e-9) continue;
    if (Math.abs(money(ticket * rate) - money(amount)) < 0.001) return true;
  }
  return false;
}

export type TowBacktest = {
  conclusion: string;
  drivers: Array<{ driver: string; rate: number; entries: number; roundTicketHits: number; hitRate: number }>;
  exclusionNote: string;
  textCells: string[];
  sumMismatches: string[];
};

/**
 * The tow sheet stores typed dollars and sums them. It has no ticket, no storage/fuel/tax/admin
 * lines, and no percent formula. Most amounts are not 27% or 30% of a round ticket, so they
 * behave as commissions already computed. History is entered as a direct commission.
 */
export function towBacktest(weeks: HistoryTowWeek[], rates: Record<string, number> = { JOSH: 0.27, ZOE: 0.3 }): TowBacktest {
  const buckets = new Map<string, number[]>();
  const textCells: string[] = [];
  const sumMismatches: string[] = [];
  for (const week of weeks) {
    const driver = week.driver.toUpperCase();
    buckets.set(driver, [...(buckets.get(driver) ?? []), ...week.entries]);
    if (week.totalText && Number.isNaN(Number(week.totalText))) textCells.push(`${week.week} ${week.driver}: total cell “${week.totalText}”`);
    if (week.flags) sumMismatches.push(`${week.week} ${week.driver}: ${week.flags}`);
  }
  const drivers = [...buckets.entries()].map(([driver, entries]) => {
    const rate = rates[driver] ?? 0;
    const hits = rate ? entries.filter((amount) => roundDollarTicket(amount, rate)).length : 0;
    return { driver, rate, entries: entries.length, roundTicketHits: hits, hitRate: entries.length ? hits / entries.length : 0 };
  });
  const summary = drivers.map((driver) => `${driver.driver} ${driver.roundTicketHits}/${driver.entries} (${Math.round(driver.hitRate * 100)}%)`).join("; ");
  return {
    conclusion: `Historical tow cells are typed dollar amounts that the sheet sums. They are not ticket totals, and the sheet has no ×27% or ×30% formula. Only ${summary} match 27% or 30% of a whole- or half-dollar ticket. Treat history as a commission entered directly. New calls store the ticket and the excluded lines, and the app computes base × the driver's percent.`,
    drivers,
    exclusionNote: "Storage, fuel surcharge, taxes, and admin fee are not on the tow sheet, so base = total − excluded cannot be replayed on history.",
    textCells,
    sumMismatches,
  };
}

export function earnedRatesBefore(weeks: HistoryTechWeek[], sheetName: string, before: string, limit: number): number[] {
  const rates: number[] = [];
  const ordered = weeks.filter((week) => week.sheet === sheetName && week.week && week.week < before && week.hours != null);
  ordered.sort((a, b) => a.week.localeCompare(b.week));
  for (const week of ordered) {
    const ladder = parseLadder(week.ladder);
    if (!ladder.length || week.hours == null) continue;
    rates.push(earnedTier({ payStyle: "ladder", straightRate: 0, tiers: ladder }, week.hours).rate);
  }
  return rates.slice(-limit);
}
