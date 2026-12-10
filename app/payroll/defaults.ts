import type { Holiday, PayrollSettings, Tier } from "./types";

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
        guaranteedBase: true,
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
        guaranteedBase: true,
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
        guaranteedBase: false,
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
        guaranteedBase: false,
      },
      {
        id: "mario",
        name: "Mario Butler",
        sheetName: "M. Butler",
        aliases: ["M. Butler", "M.  Butler", "Mario Butler", "Butler"],
        active: true,
        payStyle: "straight",
        straightRate: 20,
        tiers: ladder([
          [26, 20], [30, 20.5], [32, 21], [34, 21.5], [36, 22.25], [38, 23], [40, 23.75],
          [42, 24.75], [44, 25.75], [46, 26.75], [48, 27.75], [50, 28.75], [52, 29.75],
          [54, 30.75], [56, 31.75], [58, 32.75], [60, 33.75],
        ]),
        baseKind: "none",
        baseAmount: 0,
        baseRate: 0,
        guaranteedBase: false,
      },
      {
        id: "corley",
        name: "Corley",
        sheetName: "Corley",
        aliases: ["Corley"],
        active: false,
        payStyle: "ladder",
        straightRate: 0,
        tiers: ladder([
          [26, 40], [30, 42], [32, 42.5], [34, 43], [36, 43.75], [38, 44.5], [40, 45.25],
          [42, 46.25], [44, 47.25], [46, 48.25], [48, 49.25], [50, 50.25], [52, 51.25],
          [54, 52.25], [56, 53.25], [58, 54.25], [60, 55.25],
        ]),
        baseKind: "fixed",
        baseAmount: 1200,
        baseRate: 0,
        guaranteedBase: false,
      },
    ],
    writers: {
      commissionPercent: 8,
      baseSalaries: 1880,
      people: [
        { id: "kody", name: "Kody Whobrey", aliases: ["Kody", "Kody Whobrey", "KW"], baseSalary: 0, splitPercent: 70 },
        { id: "andrea", name: "Andrea Wilson", aliases: ["Andrea", "Andrea Wilson", "AW"], baseSalary: 0, splitPercent: 30 },
      ],
    },
    manager: {
      name: "Service manager",
      subtractPartsCost: false,
      brackets: [
        { min: 0, max: 17999.99, rate: 0 },
        { min: 20000, max: 24999.99, rate: 0.01 },
        { min: 25000, max: 29999.99, rate: 0.015 },
        { min: 30000, max: 34999.99, rate: 0.02 },
        { min: 35000, max: 39999.99, rate: 0.025 },
        { min: 40000, max: null, rate: 0.03 },
      ],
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
 * Dates the tech sheets actually paid holiday on, plus Christmas and New Year's Day.
 * July 4, 2026 is a Saturday, so the July 9 pay week is the Independence Day week.
 * September notes add holiday hours; Labor Day 2026 is Monday, September 7.
 */
export function defaultHolidays(): Holiday[] {
  return [
    { date: "2025-12-25", name: "Christmas", note: "Cook's sheet has a holiday amount beside 2025-12-24." },
    { date: "2026-01-01", name: "New Year's Day", note: "Williams' week of 2026-01-08 has a $500 holiday line. Cook has holiday pay on that stretch." },
    { date: "2026-05-25", name: "Memorial Day", note: "Williams' week of 2026-05-28 has a non-zero holiday line." },
    { date: "2026-07-03", name: "Independence Day (observed)", note: "July 4 2026 is a Saturday. Williams, Cook, and Beau have holiday pay on the week of 2026-07-09." },
    { date: "2026-07-04", name: "Independence Day", note: "Same July 9 holiday-pay week." },
    { date: "2026-09-07", name: "Labor Day", note: "September weeks add holiday hours: Williams 12, Cook 8, Beau 8. Butler's holiday hours were paid via salary." },
    { date: "2026-12-25", name: "Christmas", note: "Shop holiday. The 2026 workbook had not reached this week." },
    { date: "2027-01-01", name: "New Year's Day", note: "Shop holiday." },
  ];
}
