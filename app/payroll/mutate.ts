import type { Adjustment, AdjustmentKind } from "./types.ts";
import type { HoursClass, InvoiceFeePatch, TowCall, TowLine } from "./engine.ts";
import { parseClock } from "./engine.ts";

const KINDS = new Set<AdjustmentKind>(["bonus", "pto", "cash_advance", "reimbursement", "tier_override", "other"]);

export function parseAdjustments(raw: unknown, employeeId: string): { items: Adjustment[] } | { error: string } {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) return { error: "items is required" };
  const items: Adjustment[] = [];
  for (const entry of list) {
    const row = entry as Record<string, unknown>;
    const kind = String(row.kind || "") as AdjustmentKind;
    if (!KINDS.has(kind)) return { error: `Unknown adjustment kind “${kind}”` };
    const amount = numberOr(row.amount, 0);
    const hours = numberOr(row.hours, 0);
    if (amount == null || hours == null) return { error: "Amount and hours must be numbers" };
    items.push({
      id: String(row.id || crypto.randomUUID()),
      employeeId,
      kind,
      amount,
      hours,
      tierHours: row.tierHours == null || row.tierHours === "" ? null : numberOr(row.tierHours, 0),
      reason: String(row.reason ?? row.note ?? "").slice(0, 500),
    });
  }
  return { items };
}

export function isInvoiceFeePatch(raw: unknown): boolean {
  return Array.isArray(raw) && raw.length > 0 && raw.every((entry) => {
    const row = entry as Record<string, unknown>;
    return Boolean(row.callNumber || row.externalId) && !row.date && !row.entryDate;
  });
}

export function parseInvoiceFees(raw: unknown): { patches: InvoiceFeePatch[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "entries must be a list" };
  const patches: InvoiceFeePatch[] = [];
  for (const entry of raw) {
    const row = entry as Record<string, unknown>;
    const callNumber = String(row.callNumber || row.externalId || "").trim();
    if (!callNumber) return { error: "each invoice update needs callNumber" };
    const patch: InvoiceFeePatch = { callNumber };
    for (const key of ["fuelSurcharge", "adminFee", "otherExcluded"] as const) {
      if (!(key in row)) continue;
      if (row[key] === null || row[key] === "") patch[key] = null;
      else {
        const amount = Number(String(row[key]).replace(/[$,]/g, ""));
        if (!Number.isFinite(amount)) return { error: `${callNumber} ${key} must be a number` };
        patch[key] = amount;
      }
    }
    if ("otherExcludedNote" in row || "note" in row) patch.otherExcludedNote = String(row.otherExcludedNote ?? row.note ?? "");
    patches.push(patch);
  }
  return { patches };
}

export function parseCalls(raw: unknown, weekStart: string, driverId: string, batchId: string, source: "sheet" | "manual" = "sheet"): { calls: TowCall[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "entries must be a list" };
  const calls: TowCall[] = [];
  for (const [index, entry] of raw.entries()) {
    const row = entry as Record<string, unknown>;
    const kind = String(row.kind || row.type || "call");
    const normalized = kind === "no-call" || kind === "no_call" || kind === "no_call_night" ? "no_call_night"
      : kind === "addon" || kind === "flat" ? "addon" : "call";
    const entryDate = String(row.date || row.entryDate || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) return { error: `Entry ${index + 1} needs a date (YYYY-MM-DD)` };
    const timeText = String(row.time || "");
    const minute = timeText ? parseClock(timeText) : null;
    if (timeText && minute == null) return { error: `Entry ${index + 1} time must be HH:MM` };
    const commission = row.commission == null && row.commissionOverride == null ? null : numberOr(row.commission ?? row.commissionOverride, 0);
    if (normalized === "call" && minute == null && commission == null) return { error: `Entry ${index + 1} needs a time, or a direct commission amount` };
    const lines = parseLines(row.lines);
    if (!lines.ok) return { error: lines.error };
    const excluded = parseExcluded(row.excluded);
    if (!excluded.ok) return { error: excluded.error };
    const hoursClass = String(row.hoursClass || "auto") as HoursClass;
    if (!["auto", "on_call", "business"].includes(hoursClass)) return { error: `Entry ${index + 1} hoursClass must be auto, on_call, or business` };
    calls.push({
      id: String(row.id || crypto.randomUUID()),
      weekStart,
      driverId,
      batchId,
      kind: normalized,
      entryDate,
      minute,
      description: String(row.description || row.customer || "").slice(0, 200),
      ticketTotal: row.ticketTotal == null && row.total == null ? null : numberOr(row.ticketTotal ?? row.total, 0),
      excluded: excluded.excluded,
      lines: lines.lines,
      commissionOverride: commission,
      hoursClass,
      addonKind: row.addonKind === "weekday" || row.night === false ? "weekday" : row.addonKind === "night" || row.night === true ? "night" : "",
      addonAmount: numberOr(row.addonAmount ?? row.amount, 0) ?? 0,
      note: String(row.note || "").slice(0, 500),
      externalId: row.callNumber || row.externalId ? String(row.callNumber || row.externalId) : null,
      source,
    });
  }
  return { calls };
}

function parseLines(raw: unknown): { ok: true; lines: TowLine[] } | { ok: false; error: string } {
  if (raw == null) return { ok: true, lines: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "lines must be a list" };
  const lines: TowLine[] = [];
  for (const line of raw) {
    const row = line as Record<string, unknown>;
    const amount = numberOr(row.amount, 0);
    if (amount == null) return { ok: false, error: "Line amounts must be numbers" };
    lines.push({ category: String(row.category || row.type || "tow").slice(0, 40), amount });
  }
  return { ok: true, lines };
}

function parseExcluded(raw: unknown): { ok: true; excluded: Record<string, number> } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: true, excluded: {} };
  const excluded: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const amount = numberOr(value, 0);
    if (amount == null) return { ok: false, error: `Excluded ${key} must be a number` };
    excluded[key] = amount;
  }
  return { ok: true, excluded };
}

function numberOr(value: unknown, fallback: number): number | null {
  if (value == null || value === "") return fallback;
  const number = typeof value === "number" ? value : Number(String(value).replace(/[$,]/g, ""));
  return Number.isFinite(number) ? number : null;
}
