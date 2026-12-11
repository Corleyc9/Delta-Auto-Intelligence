import { defaultSettings, managerBrackets, supersededManagerBrackets } from "./defaults.ts";
import type { PayrollActor } from "./access.ts";
import { mergeInvoiceFees, payWeekContaining, type InvoiceFeePatch, type TowCall } from "./engine.ts";
import { emptyWeekState, type ManagerBracket, type PayrollSettings, type RequestStatus, type WeekState } from "./types.ts";

export type LocalAuth = { pinSalt: string; pinHash: string; pinIterations: number; botKeyHash: string };

export async function readLocalAuth(db: Sql): Promise<LocalAuth> {
  const row = await db.prepare(`SELECT pin_salt, pin_hash, pin_iterations, bot_key_hash FROM payroll_local_auth WHERE id = 1`).bind().first<{ pin_salt: string; pin_hash: string; pin_iterations: number; bot_key_hash: string }>();
  return { pinSalt: row?.pin_salt || "", pinHash: row?.pin_hash || "", pinIterations: Number(row?.pin_iterations) || 0, botKeyHash: row?.bot_key_hash || "" };
}

async function saveLocalAuth(db: Sql, auth: LocalAuth) {
  const updatedAt = new Date().toISOString();
  await db.prepare(
    `INSERT INTO payroll_local_auth (id, pin_salt, pin_hash, pin_iterations, bot_key_hash, updated_at) VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET pin_salt = excluded.pin_salt, pin_hash = excluded.pin_hash, pin_iterations = excluded.pin_iterations, bot_key_hash = excluded.bot_key_hash, updated_at = excluded.updated_at`,
  ).bind(auth.pinSalt, auth.pinHash, auth.pinIterations, auth.botKeyHash, updatedAt).run();
}

export async function writeStoredPin(db: Sql, salt: string, hash: string, iterations: number) {
  const current = await readLocalAuth(db);
  await saveLocalAuth(db, { ...current, pinSalt: salt, pinHash: hash, pinIterations: iterations });
}

export async function writeBotKeyHash(db: Sql, botKeyHash: string) {
  const current = await readLocalAuth(db);
  await saveLocalAuth(db, { ...current, botKeyHash });
}

export type Sql = {
  prepare(query: string): {
    bind(...args: unknown[]): {
      first<T>(): Promise<T | null>;
      all<T>(): Promise<{ results?: T[] }>;
      run(): Promise<unknown>;
    };
  };
};

const placeholderHireDates: Record<string, string> = { kody: "2018-01-01", andrea: "2025-06-01" };

function correctedHireDate(id: string, stored: string | undefined, fallback: string): string {
  if (!stored || stored === placeholderHireDates[id]) return fallback;
  return stored;
}

function sameBrackets(left: ManagerBracket[], right: ManagerBracket[]): boolean {
  return left.length === right.length && left.every((item, index) => item.min === right[index].min && item.max === right[index].max && item.rate === right[index].rate);
}

function bracketsFrom(stored: ManagerBracket[] | undefined): ManagerBracket[] {
  if (!stored?.length || supersededManagerBrackets().some((chart) => sameBrackets(stored, chart))) return managerBrackets();
  return stored;
}

export function mergeSettings(stored: Partial<PayrollSettings> | null | undefined): PayrollSettings {
  const base = defaultSettings();
  if (!stored || typeof stored !== "object") return base;
  return {
    ...base,
    ...stored,
    businessHours: { ...base.businessHours, ...(stored.businessHours ?? {}) },
    writers: {
      ...base.writers,
      ...(stored.writers ?? {}),
      people: stored.writers?.people?.length
        ? stored.writers.people.map((person) => {
          const fallback = base.writers.people.find((item) => item.id === person.id);
          return {
            payStyle: "salary" as const,
            inPool: true,
            hireDate: "",
            baseSalary: 0,
            splitPercent: 0,
            ...(fallback ?? {}),
            ...person,
            hireDate: correctedHireDate(person.id, person.hireDate, fallback?.hireDate || ""),
            experienceYears: Object.prototype.hasOwnProperty.call(person, "experienceYears") ? person.experienceYears ?? null : (fallback?.experienceYears ?? null),
          };
        })
        : base.writers.people,
    },
    manager: { ...base.manager, ...(stored.manager ?? {}), brackets: bracketsFrom(stored.manager?.brackets) },
    technicians: stored.technicians?.length ? stored.technicians.map((tech) => {
      const fallback = base.technicians.find((item) => item.id === tech.id);
      const unsetHourly = tech.qbBaseStyle !== "weekly" && !(Number(tech.baseHourlyRate) > 0);
      const adoptWeekly = unsetHourly && fallback?.qbBaseStyle === "weekly" && (fallback.qbWeeklyBase || 0) > 0;
      const adoptPackage = fallback != null && tech.salaryAmount == null && (fallback.payStyle === "salary_hourly" || fallback.payStyle === "fixed_weekly");
      return {
        salaryAmount: 0,
        fixedBilledLine: 0,
        fixedReimbursement: 0,
        qbName: "",
        qbBaseStyle: "hourly" as const,
        baseHourlyRate: 0,
        qbWeeklyBase: 0,
        ...(fallback ?? {}),
        ...tech,
        ...(adoptPackage ? {
          payStyle: fallback.payStyle,
          salaryAmount: fallback.salaryAmount,
          straightRate: fallback.straightRate,
          fixedBilledLine: fallback.fixedBilledLine,
          fixedReimbursement: fallback.fixedReimbursement,
          active: fallback.active,
          name: fallback.name,
          qbName: fallback.qbName,
          aliases: fallback.aliases,
        } : {}),
        qbBaseStyle: adoptWeekly ? "weekly" : (tech.qbBaseStyle || fallback?.qbBaseStyle || "hourly"),
        baseHourlyRate: tech.baseHourlyRate ?? fallback?.baseHourlyRate ?? 0,
        qbWeeklyBase: adoptWeekly ? (fallback?.qbWeeklyBase ?? 0) : (tech.qbWeeklyBase ?? fallback?.qbWeeklyBase ?? 0),
        baseKind: tech.id === "corley" && Number(tech.baseAmount) === 1200 ? "none" : (tech.baseKind ?? fallback?.baseKind ?? "none"),
        baseAmount: tech.id === "corley" && Number(tech.baseAmount) === 1200 ? 0 : (tech.baseAmount ?? fallback?.baseAmount ?? 0),
        salaryAmount: tech.salaryAmount ?? fallback?.salaryAmount ?? 0,
        fixedBilledLine: tech.fixedBilledLine ?? fallback?.fixedBilledLine ?? 0,
        fixedReimbursement: tech.fixedReimbursement ?? fallback?.fixedReimbursement ?? 0,
        qbName: tech.qbName || (adoptPackage ? fallback.qbName : "") || fallback?.qbName || "",
        defaultCashPay: tech.defaultCashPay ?? fallback?.defaultCashPay ?? (tech.id === "corley" ? 500 : 0),
        cashNeededThreshold: tech.cashNeededThreshold === undefined ? (fallback?.cashNeededThreshold ?? (tech.id === "stacy" || tech.id === "andrew" ? 3000 : null)) : tech.cashNeededThreshold,
        cashMode: tech.cashMode === "addition" || tech.cashMode === "split" ? tech.cashMode : (fallback?.cashMode ?? (tech.id === "corley" ? "addition" : "split")),
      };
    }) : base.technicians,
    drivers: stored.drivers?.length ? stored.drivers : base.drivers,
    holidays: stored.holidays?.length ? stored.holidays : base.holidays,
    excludedCategories: stored.excludedCategories?.length ? stored.excludedCategories : base.excludedCategories,
    towAddons: stored.towAddons?.length ? stored.towAddons : base.towAddons,
  };
}

export function normalizeWeek(raw: unknown): WeekState {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as WeekState).adjustments)) return emptyWeekState();
  const value = raw as WeekState;
  const empty = emptyWeekState();
  return {
    ...empty,
    ...value,
    hourOverrides: value.hourOverrides ?? {},
    baseHourOverrides: value.baseHourOverrides ?? {},
    writerSales: value.writerSales ?? {},
    writerBaseSalaries: value.writerBaseSalaries ?? null,
    writerBases: value.writerBases ?? {},
    manager: { ...empty.manager, ...(value.manager ?? {}) },
    adjustments: value.adjustments ?? [],
    cashPay: value.cashPay ?? {},
  };
}

export async function listWeekInputs(db: Sql): Promise<string[]> {
  const rows = await db.prepare(`SELECT week_start FROM payroll_week_inputs ORDER BY week_start`).bind().all<{ week_start: string }>();
  return (rows.results ?? []).map((row) => String(row.week_start));
}

export async function writeEmployeeCash(db: Sql, settings: PayrollSettings) {
  const updatedAt = new Date().toISOString();
  for (const tech of settings.technicians) {
    await db.prepare(
      `INSERT INTO payroll_employee_cash (employee_id, default_cash_pay, cash_needed_threshold, cash_mode, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(employee_id) DO UPDATE SET default_cash_pay = excluded.default_cash_pay, cash_needed_threshold = excluded.cash_needed_threshold, cash_mode = excluded.cash_mode, updated_at = excluded.updated_at`,
    ).bind(tech.id, tech.defaultCashPay || 0, tech.cashNeededThreshold, tech.cashMode || "split", updatedAt).run();
  }
}

export async function writeWeekCash(db: Sql, weekStart: string, lines: Array<{ id: string; cashPay: number; checkPay: number; totalPay: number; cashNeeded: boolean }>) {
  const updatedAt = new Date().toISOString();
  for (const line of lines) {
    await db.prepare(
      `INSERT INTO payroll_week_cash (week_start, employee_id, cash_pay, check_pay, gross_pay, cash_needed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(week_start, employee_id) DO UPDATE SET cash_pay = excluded.cash_pay, check_pay = excluded.check_pay, gross_pay = excluded.gross_pay, cash_needed = excluded.cash_needed, updated_at = excluded.updated_at`,
    ).bind(weekStart, line.id, line.cashPay, line.checkPay, line.totalPay, line.cashNeeded ? 1 : 0, updatedAt).run();
  }
}

export async function readSettings(db: Sql): Promise<PayrollSettings> {
  const row = await db.prepare(`SELECT settings_json FROM payroll_settings WHERE id = 1`).bind().first<{ settings_json: string }>();
  if (!row) return defaultSettings();
  try { return mergeSettings(JSON.parse(row.settings_json) as PayrollSettings); } catch { return defaultSettings(); }
}

export async function writeSettings(db: Sql, settings: PayrollSettings, actor: PayrollActor) {
  const updatedAt = new Date().toISOString();
  await db.prepare(
    `INSERT INTO payroll_settings (id, settings_json, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`,
  ).bind(JSON.stringify(settings), updatedAt).run();
  await audit(db, actor, "save_settings", "", "", { tierRule: settings.tierRule });
  return updatedAt;
}

export async function readWeek(db: Sql, weekStart: string): Promise<WeekState> {
  const row = await db.prepare(`SELECT inputs_json FROM payroll_week_inputs WHERE week_start = ?`).bind(weekStart).first<{ inputs_json: string }>();
  if (!row) return emptyWeekState();
  try { return normalizeWeek(JSON.parse(row.inputs_json)); } catch { return emptyWeekState(); }
}

export async function writeWeek(db: Sql, weekStart: string, week: WeekState, actor: PayrollActor, action = "save_week") {
  const updatedAt = new Date().toISOString();
  await db.prepare(
    `INSERT INTO payroll_week_inputs (week_start, inputs_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(week_start) DO UPDATE SET inputs_json = excluded.inputs_json, updated_at = excluded.updated_at`,
  ).bind(weekStart, JSON.stringify(week), updatedAt).run();
  await audit(db, actor, action, weekStart, "", { locked: week.locked, finalized: week.finalized });
  return updatedAt;
}

export async function readTows(db: Sql, weekStart: string, driverId = ""): Promise<TowCall[]> {
  const query = driverId
    ? `SELECT entry_json FROM payroll_tow_entries WHERE week_start = ? AND driver_id = ?`
    : `SELECT entry_json FROM payroll_tow_entries WHERE week_start = ?`;
  const bound = driverId ? db.prepare(query).bind(weekStart, driverId) : db.prepare(query).bind(weekStart);
  const rows = await bound.all<{ entry_json: string }>();
  return (rows.results ?? [])
    .map((row) => JSON.parse(row.entry_json) as TowCall)
    .sort((left, right) => left.driverId.localeCompare(right.driverId) || String(left.entryDate || "").localeCompare(String(right.entryDate || "")) || left.id.localeCompare(right.id));
}

export async function replaceBatch(db: Sql, weekStart: string, driverId: string, batchId: string, calls: TowCall[], actor: PayrollActor) {
  const updatedAt = new Date().toISOString();
  await db.prepare(`DELETE FROM payroll_tow_entries WHERE week_start = ? AND driver_id = ? AND batch_id = ?`).bind(weekStart, driverId, batchId).run();
  for (const call of calls) {
    await db.prepare(
      `INSERT INTO payroll_tow_entries (id, week_start, driver_id, batch_id, entry_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(call.id, weekStart, driverId, batchId, JSON.stringify(call), updatedAt).run();
  }
  await audit(db, actor, "replace_tow_batch", weekStart, driverId, { batchId, count: calls.length });
  return updatedAt;
}

export async function deleteTow(db: Sql, id: string, actor: PayrollActor) {
  const row = await db.prepare(`SELECT entry_json FROM payroll_tow_entries WHERE id = ?`).bind(id).first<{ entry_json: string }>();
  if (!row) return false;
  const call = JSON.parse(row.entry_json) as TowCall;
  await db.prepare(`DELETE FROM payroll_tow_entries WHERE id = ?`).bind(id).run();
  await audit(db, actor, "delete_tow", call.weekStart, call.driverId, { id });
  return true;
}

export async function audit(db: Sql, actor: PayrollActor, action: string, weekStart: string, employee: string, detail: unknown) {
  await db.prepare(
    `INSERT INTO payroll_audit (at, actor, source, action, week_start, employee, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(new Date().toISOString(), actor.actor, actor.source, action, weekStart, employee, JSON.stringify({ ...asRecord(detail), name: actor.name })).run();
}

function asRecord(detail: unknown): Record<string, unknown> {
  return detail && typeof detail === "object" ? detail as Record<string, unknown> : { detail };
}

export type ShopFinancials = {
  weekStart: string;
  endDate: string;
  source: string;
  profitSales: number;
  partsOther: number;
  sublet: number;
  partsCost: number;
  feesCost: number;
  capturedAt: string;
};

export async function readShopFinancials(db: Sql, weekStart: string): Promise<ShopFinancials | null> {
  const row = await db.prepare(
    `SELECT week_start, end_date, source, profit_sales, parts_other, sublet, parts_cost, fees_cost, captured_at
     FROM payroll_shop_financials WHERE week_start = ?`,
  ).bind(weekStart).first<Record<string, unknown>>();
  if (!row) return null;
  return {
    weekStart: String(row.week_start),
    endDate: String(row.end_date),
    source: String(row.source),
    profitSales: Number(row.profit_sales) || 0,
    partsOther: Number(row.parts_other) || 0,
    sublet: Number(row.sublet) || 0,
    partsCost: Number(row.parts_cost) || 0,
    feesCost: Number(row.fees_cost) || 0,
    capturedAt: String(row.captured_at || ""),
  };
}

export async function writeShopFinancials(db: Sql, figures: ShopFinancials & { categories?: unknown }) {
  await db.prepare(
    `INSERT INTO payroll_shop_financials
      (week_start, end_date, source, profit_sales, parts_other, sublet, parts_cost, fees_cost, detail_json, captured_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(week_start) DO UPDATE SET
      end_date = excluded.end_date, source = excluded.source, profit_sales = excluded.profit_sales,
      parts_other = excluded.parts_other, sublet = excluded.sublet, parts_cost = excluded.parts_cost,
      fees_cost = excluded.fees_cost, detail_json = excluded.detail_json, captured_at = excluded.captured_at`,
  ).bind(
    figures.weekStart, figures.endDate, figures.source, figures.profitSales, figures.partsOther, figures.sublet,
    figures.partsCost, figures.feesCost, JSON.stringify(figures.categories ?? {}), figures.capturedAt,
  ).run();
}

export async function mergeTowbookCalls(db: Sql, calls: TowCall[], actor: PayrollActor) {
  const groups = new Map<string, TowCall[]>();
  for (const call of calls) {
    const key = `${call.weekStart}|${call.driverId}`;
    groups.set(key, [...(groups.get(key) ?? []), call]);
  }
  for (const [key, incoming] of groups) {
    const [weekStart, driverId] = key.split("|");
    const existing = await readTows(db, weekStart, driverId);
    const incomingIds = new Set(incoming.map((call) => call.externalId).filter(Boolean));
    const kept = existing.filter((call) => call.source === "towbook" && call.externalId && !incomingIds.has(call.externalId));
    const merged = incoming.map((call) => {
      const previous = existing.find((item) => item.source === "towbook" && item.externalId && item.externalId === call.externalId);
      if (!previous) return call;
      return {
        ...call,
        id: previous.id,
        fuelSurcharge: previous.fuelSurcharge ?? null,
        adminFee: previous.adminFee ?? null,
        otherExcluded: previous.otherExcluded ?? null,
        otherExcludedNote: previous.otherExcludedNote || "",
      };
    });
    await replaceBatch(db, weekStart, driverId, "towbook", [...kept, ...merged], actor);
  }
}

export async function saveInvoiceFees(db: Sql, weekStart: string, patches: InvoiceFeePatch[], actor: PayrollActor) {
  const existing = await readTows(db, weekStart);
  const merged = mergeInvoiceFees(existing, patches);
  const touched = new Set(patches.map((patch) => String(patch.callNumber)));
  const updatedAt = new Date().toISOString();
  for (const call of merged.calls) {
    if (!call.externalId || !touched.has(call.externalId)) continue;
    await db.prepare(`UPDATE payroll_tow_entries SET entry_json = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(call), updatedAt, call.id).run();
  }
  await audit(db, actor, "invoice_fees", weekStart, "", { calls: patches.map((patch) => patch.callNumber) });
  return merged;
}

export function normalizeWeekStart(date: string, weekStartDay: number): string {
  return payWeekContaining(date, weekStartDay).start;
}

export type RequestRow = {
  id: string;
  submitter: string;
  created_at: string;
  updated_at: string;
  type: string;
  driver_id: string;
  employee_id: string;
  week_start: string;
  text: string;
  status: RequestStatus;
  resolution_note: string;
  links_json: string;
  notification_status: string;
  notification_error: string;
  notification_attempts: number;
};

export async function listRequests(db: Sql, status: string): Promise<RequestRow[]> {
  const open = status === "open" || !status;
  const query = open
    ? `SELECT * FROM payroll_requests WHERE status IN ('new', 'in_progress', 'needs_review') ORDER BY created_at DESC LIMIT 200`
    : `SELECT * FROM payroll_requests ORDER BY created_at DESC LIMIT 200`;
  const rows = await db.prepare(query).bind().all<RequestRow>();
  return rows.results ?? [];
}

export async function readRequest(db: Sql, id: string): Promise<RequestRow | null> {
  return db.prepare(`SELECT * FROM payroll_requests WHERE id = ?`).bind(id).first<RequestRow>();
}

export async function requestFiles(db: Sql, requestId: string) {
  const rows = await db.prepare(`SELECT id, filename, content_type, size, r2_key FROM payroll_request_files WHERE request_id = ? ORDER BY filename`).bind(requestId).all<{ id: string; filename: string; content_type: string; size: number; r2_key: string }>();
  return rows.results ?? [];
}
