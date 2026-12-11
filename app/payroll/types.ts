/** Payroll settings and one week's inputs. Rates live in settings, not in code paths that pay people. */

export type Tier = { hours: number; rate: number };

/** split: cash comes out of the check. addition: cash sits on top of an unchanged QuickBooks check. */
export type CashMode = "split" | "addition";

export type TechPlan = {
  id: string;
  name: string;
  /** Workbook tab this person came from. */
  sheetName: string;
  aliases: string[];
  active: boolean;
  /** ladder: billed hours pick a tier. salary_hourly: weekly salary plus an hourly rate. fixed_weekly: the same salary, billed-hours line, and reimbursement every week. */
  payStyle: "ladder" | "straight" | "salary_hourly" | "fixed_weekly";
  straightRate: number;
  tiers: Tier[];
  /** none: no base subtracted. fixed: a dollar base. hourly: billed hours × baseRate. */
  baseKind: "none" | "fixed" | "hourly";
  baseAmount: number;
  baseRate: number;
  /**
   * QuickBooks billed-hours line.
   * hourly: tier total − baseHourlyRate × billed hours. A rate of 0 means the rate is not set.
   * weekly: tier total − qbWeeklyBase, and the line is never below $0.
   */
  qbBaseStyle: "hourly" | "weekly";
  baseHourlyRate: number;
  qbWeeklyBase: number;
  /** Weekly salary added before the hourly or fixed billed-hours line. */
  salaryAmount: number;
  /** Fixed QuickBooks billed-hours line, used by a fixed weekly package. */
  fixedBilledLine: number;
  /** Paid every week and kept off the wage lines. */
  fixedReimbursement: number;
  /** Name on the QuickBooks employee, when it differs from the sheet. */
  qbName: string;
  /**
   * When true, the tech is paid at least the base. The bonus is only production above the base
   * and is never negative. Stacy and Andrew use this. Everyone else follows the sheet:
   * bonus = production − base, which can be negative.
   */
  guaranteedBase: boolean;
  /** Standing cash each week when the week does not type a different amount. Devin Corley is 500. Techs are 0. */
  defaultCashPay: number;
  /** Gross pay above this flags Cash Needed. Null means no flag. Stacy and Andrew Nelson are 3000. */
  cashNeededThreshold: number | null;
  cashMode: CashMode;
};

export type WriterPlan = {
  id: string;
  name: string;
  aliases: string[];
  /** Default weekly base: salary portion, or a starting hourly total. The week can override it. */
  baseSalary: number;
  /** salary: a salary portion. hourly: enter that week's hourly total pay. */
  payStyle: "salary" | "hourly";
  /** YYYY-MM-DD. Time at Delta, used only when years of experience is blank. */
  hireDate: string;
  /** Total years of experience. When set, this picks the share instead of the hire date. */
  experienceYears: number | null;
  /** Posted sales of writers in the pool are combined. A service manager is left out. */
  inPool: boolean;
  /** Kept so older saved settings still load. Pay uses tenure, not this percent. */
  splitPercent: number;
};

export type ManagerBracket = {
  /** Inclusive lower bound. */
  min: number;
  /** Inclusive upper bound. Null means no upper bound. */
  max: number | null;
  /** Decimal rate. 0.01 is 1%. The rate applies to the whole profit amount. */
  rate: number;
};

export type DriverPlan = {
  id: string;
  name: string;
  aliases: string[];
  /** Decimal. 0.27 is 27% of the commission base. */
  commissionPercent: number;
  /** Flat stipend for one on-call period with no calls. Default $50. */
  noCallNightAmount: number;
};

export type Holiday = {
  date: string;
  name: string;
  /** Why this date was seeded. Editable with the rest of the calendar. */
  note: string;
};

export type BusinessHours = {
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Minutes from midnight, Central. 8:00 AM is 480. Inclusive. */
  startMinute: number;
  /** Minutes from midnight, Central. 5:00 PM is 1020. Inclusive. */
  endMinute: number;
};

export type ExcludedCategory = { id: string; name: string };

export type PayrollSettings = {
  /**
   * How a tier is chosen when nobody has overridden it.
   * week_billed_hours is the only rule: the highest rung the week's billed hours reach.
   * The value is stored so a later rule can be added without a migration.
   * The 6-month average is not a tier rule. It is only the PTO / holiday rate.
   */
  tierRule: "week_billed_hours";
  /** Sheet block divides a 26-week total by this number. */
  ptoAverageWeeks: number;
  technicians: TechPlan[];
  writers: {
    commissionPercent: number;
    /** Combined base salaries subtracted before the split, matching the sheet's one "base salaries" cell. */
    baseSalaries: number;
    people: WriterPlan[];
  };
  manager: {
    name: string;
    brackets: ManagerBracket[];
    /**
     * Profit $ is already net of parts cost. Turn this on to also subtract
     * Parts Cost + fees cost, matching workbook weeks that filled row 15.
     */
    subtractPartsCost: boolean;
  };
  drivers: DriverPlan[];
  /** Allowed flat add-on amounts from the tow sheet ($25, $50, $100, $150). 0 is always allowed. */
  towAddons: number[];
  /** Taken out of the call total before the commission percent. */
  excludedCategories: ExcludedCategory[];
  /** Monday–Friday 8:00–5:00 Central unless edited. Commission is only for on-call time outside this window. */
  businessHours: BusinessHours;
  /** Shop holidays count as on-call for the whole day. Default on. */
  holidayCountsAsOnCall: boolean;
  holidays: Holiday[];
  /** 0 = Sunday … 6 = Saturday. Pay weeks start on this day. Default Wednesday. */
  weekStartDay: number;
  /** Drivers' on-call sheets are due on this weekday. Default Wednesday. */
  sheetDueDay: number;
};

export type AdjustmentKind = "bonus" | "pto" | "cash_advance" | "reimbursement" | "tier_override" | "other";

export type Adjustment = {
  id: string;
  employeeId: string;
  kind: AdjustmentKind;
  amount: number;
  hours: number;
  tierHours: number | null;
  reason: string;
};

export type WeekState = {
  locked: boolean;
  finalized: boolean;
  lockedAt: string | null;
  /** Manual billed hours. Missing key means "use Tekmetric". */
  hourOverrides: Record<string, number>;
  /** When set, the hourly base uses these hours instead of billed hours. That is a sheet error and is flagged. */
  baseHourOverrides: Record<string, number>;
  /** Manual writer sales. Missing key means "use Tekmetric Posted". */
  writerSales: Record<string, number>;
  /** Combined writer base for this week. Null uses the settings default. */
  writerBaseSalaries: number | null;
  /** Per-writer base for this week. Missing key uses that writer's default. */
  writerBases: Record<string, number>;
  manager: {
    profitSales: number | null;
    partsOther: number | null;
    sublet: number | null;
    /** When set, pay uses this rate and a check fires if it is not the bracket rate. */
    rateOverride: number | null;
  };
  adjustments: Adjustment[];
  /** Typed cash for the week. A missing id uses defaultCashPay. Split mode does not fill the overflow by itself. */
  cashPay: Record<string, number>;
};

export type TowEntry = {
  id: string;
  weekStart: string;
  driverId: string;
  batchId: string;
  entryDate: string;
  description: string;
  amount: number;
  /** "" | "night" | "weekday" */
  addonKind: "" | "night" | "weekday";
  addonAmount: number;
  note: string;
};

export type PayrollCheck = {
  code:
    | "missing_sum"
    | "text_number"
    | "hours_mismatch"
    | "manager_rate"
    | "split"
    | "duplicate_week"
    | "negative_pay"
    | "above_earned"
    | "pto_history"
    | "manual_entry"
    | "no_bracket"
    | "addon"
    | "business_hours"
    | "sheet_missing"
    | "direct_commission"
    | "unknown_category"
    | "invoice_detail"
    | "profit_fallback"
    | "qb_base"
    | "qb_line"
    | "cash_needed";
  severity: "warning" | "error";
  message: string;
  employee?: string;
};

export type RequestStatus = "new" | "in_progress" | "done" | "needs_review";
export type RequestType = "tow_sheet" | "note";

export const emptyWeekState = (): WeekState => ({
  locked: false,
  finalized: false,
  lockedAt: null,
  hourOverrides: {},
  baseHourOverrides: {},
  writerSales: {},
  writerBaseSalaries: null,
  writerBases: {},
  manager: { profitSales: null, partsOther: null, sublet: null, rateOverride: null },
  adjustments: [],
  cashPay: {},
});
