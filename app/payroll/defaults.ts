import type { Holiday, ManagerBracket, PayrollSettings, Tier } from "./types";

function ladder(pairs: Array<[number, number]>): Tier[] {
  return pairs.map(([hours, rate]) => ({ hours, rate }));
}

/** Current plans taken from the workbook. Every number here is a setting, not a hard-coded pay path. */
export function defaultSettings(): PayrollSettings {
  return {
    tierRule: "week_billed_hours",
    ptoAverageWeeks: 26,
    technicians: [
      {
        id: "stacy",
        name: "Stacy Williams",
        sheetName: "Williams",
        aliases: ["Williams", "Stacy Williams", "Stacy"],
        active: true,
        payStyle: "ladder",
        straightRate: 0,
        tiers: ladder([
          [30, 45], [32, 45.5], [34, 46], [36, 46.75], [38, 47.5], [40, 48.25], [42, 49.25],
          [44, 50.25], [46, 51.25], [48, 52.25], [50, 53.25], [52, 54.25], [54, 55.25],
          [56, 56.25], [58, 57.25], [60, 58.25],
        ]),
        baseKind: "fixed",
        baseAmount: 1800,
        baseRate: 0,
        qbBaseStyle: "weekly",
        baseHourlyRate: 0,
        qbWeeklyBase: 1800,
        salaryAmount: 0,
        fixedBilledLine: 0,
        fixedReimbursement: 0,
        qbName: "",
        guaranteedBase: true,
        defaultCashPay: 0,
        cashNeededThreshold: 3000,
        cashMode: "split",
      },
      {
        id: "andrew",
        name: "Andrew Nelson",
        sheetName: "Nelson",
        aliases: ["Nelson", "Andrew Nelson", "Andrew"],
        active: true,
        payStyle: "ladder",
        straightRate: 0,
        tiers: ladder([
          [30, 0], [32, 34.38], [34, 34.88], [36, 35.38], [38, 36.13], [40, 36.88], [42, 37.63],
          [44, 38.63], [46, 39.63], [48, 40.63], [50, 41.63], [52, 42.63], [54, 43.63],
          [56, 44.63], [58, 45.63], [60, 46.63],
        ]),
        baseKind: "fixed",
        baseAmount: 1100,
        baseRate: 34.38,
        qbBaseStyle: "weekly",
        baseHourlyRate: 0,
        qbWeeklyBase: 1100,
        salaryAmount: 0,
        fixedBilledLine: 0,
        fixedReimbursement: 0,
        qbName: "",
        guaranteedBase: true,
        defaultCashPay: 0,
        cashNeededThreshold: 3000,
        cashMode: "split",
      },
      {
        id: "cook",
        name: "Cook",
        sheetName: "Cook",
        aliases: ["Cook", "Mike Cook", "MIKE COOK"],
        active: true,
        payStyle: "ladder",
        straightRate: 0,
        tiers: ladder([
          [26, 31], [30, 31.5], [32, 32], [34, 32.5], [36, 33], [38, 33.75], [40, 34.5],
          [42, 35.25], [44, 36.25], [46, 37.25], [48, 38.25], [50, 39.25], [52, 40.25],
        ]),
        baseKind: "hourly",
        baseAmount: 0,
        baseRate: 31,
        qbBaseStyle: "weekly",
        baseHourlyRate: 0,
        qbWeeklyBase: 806,
        salaryAmount: 0,
        fixedBilledLine: 0,
        fixedReimbursement: 0,
        qbName: "",
        guaranteedBase: false,
        defaultCashPay: 0,
        cashNeededThreshold: null,
        cashMode: "split",
      },
      {
        id: "beau",
        name: "Beau Corley",
        sheetName: "B Corley",
        aliases: ["B Corley", "Beau Corley", "Beau"],
        active: true,
        payStyle: "ladder",
        straightRate: 0,
        tiers: ladder([
          [26, 28], [30, 28.5], [32, 29], [34, 29.5], [36, 30.25], [38, 31], [40, 31.75],
          [42, 32.75], [44, 33.75], [46, 34.75], [48, 35.75], [50, 36.75], [52, 37.75],
          [54, 38.75], [56, 39.75], [58, 40.75], [60, 41.75],
        ]),
        baseKind: "fixed",
        baseAmount: 728,
        baseRate: 28,
        qbBaseStyle: "weekly",
        baseHourlyRate: 0,
        qbWeeklyBase: 728,
        salaryAmount: 0,
        fixedBilledLine: 0,
        fixedReimbursement: 0,
        qbName: "",
        guaranteedBase: false,
        defaultCashPay: 0,
        cashNeededThreshold: null,
        cashMode: "split",
      },
      {
        id: "mario",
        name: "Mario Butler",
        sheetName: "M. Butler",
        aliases: ["M. Butler", "M.  Butler", "Mario Butler", "Butler"],
        active: true,
        payStyle: "salary_hourly",
        straightRate: 20,
        tiers: ladder([
          [26, 20], [30, 20.5], [32, 21], [34, 21.5], [36, 22.25], [38, 23], [40, 23.75],
          [42, 24.75], [44, 25.75], [46, 26.75], [48, 27.75], [50, 28.75], [52, 29.75],
          [54, 30.75], [56, 31.75], [58, 32.75], [60, 33.75],
        ]),
        baseKind: "none",
        baseAmount: 0,
        baseRate: 0,
        qbBaseStyle: "weekly",
        baseHourlyRate: 0,
        qbWeeklyBase: 0,
        salaryAmount: 650,
        fixedBilledLine: 0,
        fixedReimbursement: 0,
        qbName: "",
        guaranteedBase: false,
        defaultCashPay: 0,
        cashNeededThreshold: null,
        cashMode: "split",
      },
      {
        id: "corley",
        name: "Devin Corley",
        sheetName: "Corley",
        aliases: ["Corley", "Devin Corley", "Christopher Corley #2"],
        active: true,
        payStyle: "fixed_weekly",
        straightRate: 0,
        tiers: ladder([
          [26, 40], [30, 42], [32, 42.5], [34, 43], [36, 43.75], [38, 44.5], [40, 45.25],
          [42, 46.25], [44, 47.25], [46, 48.25], [48, 49.25], [50, 50.25], [52, 51.25],
          [54, 52.25], [56, 53.25], [58, 54.25], [60, 55.25],
        ]),
        baseKind: "none",
        baseAmount: 0,
        baseRate: 0,
        qbBaseStyle: "weekly",
        baseHourlyRate: 0,
        qbWeeklyBase: 0,
        salaryAmount: 1600,
        fixedBilledLine: 300,
        fixedReimbursement: 505,
        qbName: "Christopher Corley #2",
        guaranteedBase: false,
        defaultCashPay: 500,
        cashNeededThreshold: null,
        cashMode: "addition",
      },
    ],
    writers: {
      commissionPercent: 8,
      baseSalaries: 1880,
      people: [
        { id: "kody", name: "Kody Whobrey", aliases: ["Kody", "Kody Whobrey", "KW"], baseSalary: 0, payStyle: "salary", hireDate: "2024-02-07", experienceYears: 5, inPool: true, splitPercent: 70 },
        { id: "andrea", name: "Andrea Wilson", aliases: ["Andrea", "Andrea Wilson", "AW"], baseSalary: 0, payStyle: "hourly", hireDate: "2026-01-19", experienceYears: null, inPool: true, splitPercent: 0 },
      ],
    },
    manager: {
      name: "Service manager",
      subtractPartsCost: false,
      brackets: managerBrackets(),
    },
    drivers: [
      { id: "josh", name: "Josh", aliases: ["JOSH", "Josh"], commissionPercent: 0.27, noCallNightAmount: 50 },
      { id: "zoe", name: "Zoe", aliases: ["ZOE", "Zoe"], commissionPercent: 0.3, noCallNightAmount: 50 },
    ],
    towAddons: [25, 50, 100, 150],
    excludedCategories: [
      { id: "storage", name: "Storage" },
      { id: "fuel", name: "Fuel surcharge" },
      { id: "tax", name: "Taxes" },
      { id: "admin", name: "Admin fee" },
    ],
    businessHours: { days: [1, 2, 3, 4, 5], startMinute: 8 * 60, endMinute: 17 * 60 },
    holidayCountsAsOnCall: true,
    holidays: defaultHolidays(),
    weekStartDay: 3,
    sheetDueDay: 3,
  };
}

/**
 * Written chart, with both ends confirmed by Devin.
 * Under $20,000 is 0%, including $18,000–$19,999.99.
 * $40,000 and up is 3% with no upper limit. The rate applies to the whole amount.
 */
export function managerBrackets(): ManagerBracket[] {
  return [
    { min: 0, max: 19999.99, rate: 0 },
    { min: 20000, max: 24999.99, rate: 0.01 },
    { min: 25000, max: 29999.99, rate: 0.015 },
    { min: 30000, max: 34999.99, rate: 0.02 },
    { min: 35000, max: 39999.99, rate: 0.025 },
    { min: 40000, max: null, rate: 0.03 },
  ];
}

/** Saved copies of earlier charts are replaced by the confirmed table. */
export function supersededManagerBrackets(): ManagerBracket[][] {
  const middle = [
    { min: 25000, max: 29999.99, rate: 0.015 },
    { min: 30000, max: 34999.99, rate: 0.02 },
    { min: 35000, max: 39999.99, rate: 0.025 },
  ];
  return [
    [
      { min: 0, max: 17999.99, rate: 0 },
      { min: 20000, max: 24999.99, rate: 0.01 },
      ...middle,
      { min: 40000, max: null, rate: 0.03 },
    ],
    [
      { min: 0, max: 17999.99, rate: 0 },
      { min: 18000, max: 24999.99, rate: 0.01 },
      ...middle,
      { min: 40000, max: 44999.99, rate: 0.03 },
      { min: 45000, max: null, rate: 0.02 },
    ],
  ];
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function weekday(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function nthWeekday(year: number, month: number, dow: number, n: number): string {
  const first = weekday(year, month, 1);
  return isoDate(year, month, 1 + ((dow - first + 7) % 7) + (n - 1) * 7);
}

function lastWeekday(year: number, month: number, dow: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return isoDate(year, month, last - ((weekday(year, month, last) - dow + 7) % 7));
}

/**
 * Shop holidays that count as on-call all day. The list is editable on Settings.
 * Thanksgiving is the fourth Thursday in November. Memorial Day is the last Monday
 * in May. Labor Day is the first Monday in September. July 4, 2026 is a Saturday,
 * so that year also includes the observed Friday the tech sheets paid.
 */
export function defaultHolidays(): Holiday[] {
  const years = [2025, 2026, 2027];
  const holidays: Holiday[] = [];
  for (const year of years) {
    holidays.push(
      { date: isoDate(year, 1, 1), name: "New Year's Day", note: year === 2026 ? "Williams' week of 2026-01-08 has a $500 holiday line. Cook has holiday pay on that stretch." : "Shop holiday." },
      { date: lastWeekday(year, 5, 1), name: "Memorial Day", note: year === 2026 ? "Williams' week of 2026-05-28 has a non-zero holiday line." : "Last Monday in May." },
      { date: isoDate(year, 7, 4), name: "Independence Day", note: year === 2026 ? "July 4 2026 is a Saturday. Williams, Cook, and Beau have holiday pay on the week of 2026-07-09." : "Shop holiday." },
      { date: nthWeekday(year, 9, 1, 1), name: "Labor Day", note: year === 2026 ? "September weeks add holiday hours: Williams 12, Cook 8, Beau 8. Butler's holiday hours were paid via salary." : "First Monday in September." },
      { date: nthWeekday(year, 11, 4, 4), name: "Thanksgiving", note: "Fourth Thursday in November. The whole day is on-call." },
      { date: isoDate(year, 12, 24), name: "Christmas Eve", note: year === 2025 ? "Cook's sheet has a holiday amount beside 2025-12-24." : "Shop holiday." },
      { date: isoDate(year, 12, 25), name: "Christmas", note: year === 2025 ? "Christmas Day." : "Shop holiday." },
    );
  }
  holidays.push({ date: "2026-07-03", name: "Independence Day (observed)", note: "July 4 2026 is a Saturday. Same July 9 holiday-pay week." });
  holidays.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return holidays;
}
