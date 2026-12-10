import { findPerson, money, type TowCall, type TowLine } from "./engine.ts";
import type { PayrollSettings } from "./types.ts";

export type TowbookRow = Record<string, string>;

const CALL_KEYS = ["call #", "call number", "call no", "call#", "call id", "invoice #", "invoice number", "invoice no", "invoice"];
const DRIVER_KEYS = ["driver", "driver name", "primary driver", "operator"];
const DATE_KEYS = ["dispatch date", "call date", "received date", "create date", "date", "received"];
const TIME_KEYS = ["dispatch time", "call time", "received time", "time"];
const WHEN_KEYS = ["dispatch", "dispatched", "received at", "call date/time", "datetime", "date/time"];
const DESC_KEYS = ["reason", "call reason", "account", "notes", "po", "description", "customer"];
const TOTAL_KEYS = ["invoice total", "total charges", "total", "amount", "invoice amount"];
const TAX_KEYS = ["tax", "sales tax", "invoice tax"];
const ITEM_KEYS = ["rate item", "item", "charge", "line item", "service"];
const PRICE_KEYS = ["price", "rate", "unit price"];
const QTY_KEYS = ["qty", "quantity"];
const LINE_AMOUNT_KEYS = ["line total", "extended", "line amount"];

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function pick(row: TowbookRow, keys: string[]): string {
  const entries = Object.entries(row);
  for (const key of keys) {
    const found = entries.find(([name]) => norm(name) === key);
    if (found && found[1].trim()) return found[1].trim();
  }
  for (const key of keys) {
    if (key.length < 5) continue;
    const found = entries.find(([name]) => norm(name).includes(key));
    if (found && found[1].trim()) return found[1].trim();
  }
  return "";
}

export function parseMoney(value: string): number | null {
  const text = value.trim();
  if (!text || text === "-" || text === "—") return null;
  const negative = /^\(.*\)$/.test(text) || text.startsWith("-");
  const number = Number(text.replace(/[$,()]/g, ""));
  if (!Number.isFinite(number)) return null;
  return negative ? -Math.abs(number) : number;
}

function categoryFor(name: string): string {
  const text = name.toLowerCase();
  if (/storage|impound/.test(text)) return "storage";
  if (/fuel/.test(text)) return "fuel";
  if (/\btax\b|sales tax/.test(text)) return "tax";
  if (/admin/.test(text)) return "admin";
  return "tow";
}

function parseWhen(dateText: string, timeText: string, combined: string): { date: string; minute: number | null } | null {
  const source = combined || `${dateText} ${timeText}`.trim();
  const match = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(source) || /^(\d{4})-(\d{2})-(\d{2})/.exec(source);
  if (!match) return null;
  const date = match[1].length === 4
    ? `${match[1]}-${match[2]}-${match[3]}`
    : `${match[3].length === 2 ? `20${match[3]}` : match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  const clock = /(\d{1,2}):(\d{2})\s*([ap]m)?/i.exec(timeText || source.slice(match[0].length));
  if (!clock) return { date, minute: null };
  let hour = Number(clock[1]);
  const minute = Number(clock[2]);
  const ampm = (clock[3] || "").toLowerCase();
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return { date, minute: null };
  return { date, minute: hour * 60 + minute };
}

type Group = {
  callNumber: string;
  driver: string;
  date: string;
  minute: number | null;
  description: string;
  total: number | null;
  tax: number;
  lines: TowLine[];
};

function groupRows(rows: TowbookRow[]): Group[] {
  const groups = new Map<string, Group>();
  rows.forEach((row, index) => {
    const callNumber = pick(row, CALL_KEYS) || `row-${index + 1}`;
    const when = parseWhen(pick(row, DATE_KEYS), pick(row, TIME_KEYS), pick(row, WHEN_KEYS));
    const item = pick(row, ITEM_KEYS);
    const qty = parseMoney(pick(row, QTY_KEYS)) ?? 1;
    const price = parseMoney(pick(row, PRICE_KEYS));
    const lineAmount = parseMoney(pick(row, LINE_AMOUNT_KEYS));
    const amount = lineAmount ?? (price != null ? price * qty : null);
    const existing = groups.get(callNumber);
    const group = existing ?? {
      callNumber,
      driver: pick(row, DRIVER_KEYS),
      date: when?.date || "",
      minute: when?.minute ?? null,
      description: pick(row, DESC_KEYS),
      total: parseMoney(pick(row, TOTAL_KEYS)),
      tax: parseMoney(pick(row, TAX_KEYS)) ?? 0,
      lines: [],
    };
    if (!existing) groups.set(callNumber, group);
    if (!group.driver) group.driver = pick(row, DRIVER_KEYS);
    if (!group.date && when?.date) group.date = when.date;
    if (group.minute == null && when?.minute != null) group.minute = when.minute;
    if (!group.description) group.description = pick(row, DESC_KEYS);
    if (group.total == null) group.total = parseMoney(pick(row, TOTAL_KEYS));
    if (!group.tax) group.tax = parseMoney(pick(row, TAX_KEYS)) ?? 0;
    if (item && amount != null) group.lines.push({ category: categoryFor(item), amount });
  });
  return [...groups.values()];
}

export type TowbookImport = {
  calls: TowCall[];
  skipped: string[];
};

/** Map a Towbook export (one row per call, or one row per invoice line) onto payroll calls. */
export function towbookCalls(rows: TowbookRow[], settings: PayrollSettings, weekStartFor: (date: string) => string): TowbookImport {
  const calls: TowCall[] = [];
  const skipped: string[] = [];
  for (const group of groupRows(rows)) {
    if (!group.date) {
      skipped.push(`${group.callNumber}: no dispatch date`);
      continue;
    }
    const driver = findPerson(settings.drivers, group.driver);
    if (!driver) {
      skipped.push(`${group.callNumber}: driver “${group.driver || "blank"}” is not on the payroll list`);
      continue;
    }
    const excluded: Record<string, number> = {};
    const lines = group.lines.filter((line) => {
      if (line.category === "tow") return true;
      excluded[line.category] = (excluded[line.category] || 0) + line.amount;
      return false;
    });
    if (group.tax) excluded.tax = (excluded.tax || 0) + group.tax;
    const ticket = group.total ?? lines.reduce((sum, line) => sum + line.amount, 0) + Object.values(excluded).reduce((sum, amount) => sum + amount, 0);
    calls.push({
      id: `towbook-${group.callNumber}`,
      weekStart: weekStartFor(group.date),
      driverId: driver.id,
      batchId: "towbook",
      kind: "call",
      entryDate: group.date,
      minute: group.minute,
      description: group.description || `Call ${group.callNumber}`,
      ticketTotal: ticket,
      excluded,
      lines,
      commissionOverride: null,
      hoursClass: "auto",
      addonKind: "",
      addonAmount: 0,
      note: "",
      externalId: group.callNumber,
      source: "towbook",
    });
  }
  return { calls, skipped };
}

function callAnalysisWhen(value: string): { date: string; minute: number | null } | null {
  const text = value.trim();
  if (!text) return null;
  const wall = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(text);
  if (wall) return { date: `${wall[1]}-${wall[2]}-${wall[3]}`, minute: Number(wall[4]) * 60 + Number(wall[5]) };
  const serial = Number(text);
  if (Number.isFinite(serial) && serial > 20000) {
    const utc = Date.UTC(1899, 11, 30) + Math.round(serial * 86400000);
    const stamp = new Date(utc);
    return { date: stamp.toISOString().slice(0, 10), minute: stamp.getUTCHours() * 60 + stamp.getUTCMinutes() };
  }
  return parseWhen(text, "", text);
}

/** Towbook Reports → Dispatching Reports → Call Analysis → Export to Excel. */
export function callAnalysisCalls(rows: TowbookRow[], settings: PayrollSettings, weekStartFor: (date: string) => string): TowbookImport & { skipped: string[] } {
  const calls: TowCall[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    const callNumber = pick(row, ["call number"]) || pick(row, ["invoice number"]);
    const status = pick(row, ["status"]);
    if (status && status.toLowerCase() !== "completed") {
      skipped.push(`${callNumber || "row"}: not completed`);
      continue;
    }
    const when = callAnalysisWhen(pick(row, ["dispatched"]) || pick(row, ["received"]));
    if (!callNumber || !when?.date) {
      skipped.push(`${callNumber || "row"}: missing call number or dispatch time`);
      continue;
    }
    const driver = findPerson(settings.drivers, pick(row, ["driver"]));
    if (!driver) {
      skipped.push(`${callNumber}: driver “${pick(row, ["driver"]) || "blank"}” is not on the payroll list`);
      continue;
    }
    const towing = parseMoney(pick(row, ["towing services sub total"])) ?? 0;
    const recovery = parseMoney(pick(row, ["recovery sub total"])) ?? 0;
    const storage = ["storage fees sub total", "storage notification fees sub total", "storage adminstration fees sub total"]
      .reduce((sum, key) => sum + (parseMoney(pick(row, [key])) ?? 0), 0);
    const parts = parseMoney(pick(row, ["parts sub total"])) ?? 0;
    const tax = parseMoney(pick(row, ["tax"])) ?? 0;
    const reason = pick(row, ["reason"]);
    calls.push({
      id: `towbook-${callNumber}`,
      weekStart: weekStartFor(when.date),
      driverId: driver.id,
      batchId: "towbook",
      kind: "call",
      entryDate: when.date,
      minute: when.minute,
      description: reason,
      ticketTotal: towing + recovery + storage + parts + tax,
      excluded: { storage, tax, parts },
      lines: [],
      commissionOverride: null,
      hoursClass: "auto",
      addonKind: "",
      addonAmount: 0,
      note: "",
      externalId: callNumber,
      source: "towbook",
      grossServices: money(towing + recovery),
      fuelSurcharge: null,
      adminFee: null,
      otherExcluded: null,
      otherExcludedNote: "",
    });
  }
  return { calls, skipped };
}

export function isCallAnalysis(rows: TowbookRow[]): boolean {
  const keys = new Set(rows.flatMap((row) => Object.keys(row).map((key) => key.trim().toLowerCase())));
  return keys.has("call number") && keys.has("towing services sub total");
}

export function parseCsv(text: string): TowbookRow[] {
  const rows: string[][] = [];
  let cell = "";
  let row: string[] = [];
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted && char === '"' && source[index + 1] === '"') { cell += '"'; index += 1; continue; }
    if (char === '"') { quoted = !quoted; continue; }
    if (!quoted && char === ",") { row.push(cell); cell = ""; continue; }
    if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      continue;
    }
    cell += char;
  }
  if (cell || row.length) { row.push(cell); if (row.some((value) => value.trim())) rows.push(row); }
  if (rows.length < 2) return [];
  const headerIndex = Math.max(0, rows.findIndex((line) => line.some((cell) => cell.trim() === "Call Number" || cell.trim() === "Call #")));
  const headers = rows[headerIndex].map((header) => header.trim());
  return rows.slice(headerIndex + 1).map((values) => {
    const record: TowbookRow = {};
    headers.forEach((header, index) => { if (header) record[header] = values[index] ?? ""; });
    return record;
  });
}
