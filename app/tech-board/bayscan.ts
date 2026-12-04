// v1.6.18: Bay Scan scanner boxes (Pi + OBDLink). Pure (no React/Cloudflare) so it is unit-testable.
// Scoped device key BAYSCAN_DEVICE_KEY is accepted ONLY by POST /api/bayscan/scan,
// POST /api/bayscan/photo-request, POST /api/bayscan/scan-request/claim, and POST /api/bayscan/scan-request/status.
// A scan is triage, not a diagnosis. Board D1 only — never Tekmetric.
import { normalizeDtcs } from "./dtc.ts";

export const BAYSCAN_LABEL = "Check-in scan (triage, not a diagnosis)";
export const DEVICE_HEADER = "x-bayscan-device";
const s = (value: unknown, max = 200) => String(value ?? "").trim().slice(0, max);

function timingSafeEqual(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * BAYSCAN_DEVICE_KEY formats:
 *  - one shared key: "<key>" (any device id allowed)
 *  - per device: "bay1:<key1>,bay2:<key2>" or JSON {"bay1":"<key1>","bay2":"<key2>"}
 * The device id comes from the x-bayscan-device header (falls back to body deviceId).
 */
export function parseDeviceKeys(secret: unknown): { shared: string; devices: Map<string, string> } {
  const raw = typeof secret === "string" ? secret.trim() : "";
  const devices = new Map<string, string>();
  if (!raw) return { shared: "", devices };
  if (raw.startsWith("{")) {
    try { for (const [id, key] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) if (id && typeof key === "string" && key.trim()) devices.set(id.trim().toLowerCase(), key.trim()); }
    catch { /* invalid JSON → disabled */ }
    return { shared: "", devices };
  }
  if (/^[A-Za-z0-9_.-]{1,40}:[^,]+(,[A-Za-z0-9_.-]{1,40}:[^,]+)*$/.test(raw)) {
    for (const part of raw.split(",")) { const i = part.indexOf(":"); devices.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim()); }
    return { shared: "", devices };
  }
  return { shared: raw, devices };
}

/** null = allowed; otherwise an error Response. Never echoes the key. */
export function deviceAuth(authorization: string | null, deviceId: string, secret: unknown): Response | null {
  const { shared, devices } = parseDeviceKeys(secret);
  if (!shared && !devices.size) return Response.json({ error: "Bay Scan is disabled (BAYSCAN_DEVICE_KEY is not set)" }, { status: 503 });
  const match = String(authorization || "").match(/^Bearer\s+(.+)$/i);
  const given = match ? match[1].trim() : "";
  const id = deviceId.trim().toLowerCase();
  const expected = devices.size ? (devices.get(id) ?? "") : shared;
  if (!given || !expected || !timingSafeEqual(given, expected)) return Response.json({ error: "Invalid device key" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  return null;
}

export const normalizeVin = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const validVin = (vin: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(vin);

/** Header badge for scans still waiting on a writer. Hidden when the count is zero. */
export function unmatchedHeaderBadge(count: number): { count: number; href: "#unmatched-scans"; label: string } | null {
  const n = Number.isInteger(count) && count > 0 ? count : 0;
  if (!n) return null;
  return { count: n, href: "#unmatched-scans", label: n === 1 ? "1 unmatched" : `${n} unmatched` };
}

/** Row title. An empty or missing VIN is kept, and labeled so it is not shown as a blank VIN. */
export function unmatchedVinLabel(vin: unknown) {
  const clean = normalizeVin(vin);
  return validVin(clean) ? `VIN ${clean}` : "VIN unreadable";
}

/** Known OBD status words. Anything else is kept as sent (lowercased) — never collapsed to "stored". */
export const SCAN_CODE_STATUSES = ["confirmed", "pending", "permanent", "active", "history", "stored"] as const;
export type ScanCode = { code: string; status: string; desc: string };
/**
 * v1.6.43: what a module did when the Pi asked it. "answered" = it replied (codes may be empty), "no_response" = it never
 * replied or the Pi marked it silent, "not_equipped" = confirmed absent from this vehicle. "" = a stored scan from before
 * this field existed (shown as "No codes", the old wording, because nothing says otherwise).
 */
export type ModuleStatus = "answered" | "no_response" | "not_equipped" | "";
export type ScanModule = { name: string; addr: string; codes: ScanCode[]; status?: ModuleStatus };
export type BayScan = { deviceId: string; vin: string; odometer: number | null; protocol: string; scannedAt: string; battery: number | null;
  modules: ScanModule[]; milOn: boolean; readinessSummary: string; discovery?: ScanDiscovery };
/** v1.6.43: how the Pi found the modules on this vehicle (kept for the report and for debugging a silent module). */
export type ScanDiscovery = { method: string; ms: number; present: string[]; unlisted: string[] };
export function parseDiscovery(value: unknown): ScanDiscovery | undefined {
  if (!value || typeof value !== "object") return undefined;
  const d = value as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 80).map((x) => s(x, 20)).filter(Boolean);
  const ms = Number(d.ms);
  return { method: s(d.method, 60), ms: Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0, present: list(d.present), unlisted: list(d.unlisted) };
}
/** One check-in photo stored for a scan, as the board shows it. */
export type ScanPhotoView = { id: number; attachStatus: string; attachError: string };
/** Latest Bay Scan attached to an RO, as the ticket drawer shows it. */
export type RoScanView = { id: number; tekStatus: string; tekError: string; modules: ScanModule[]; readinessSummary: string;
  vin?: string; photos?: ScanPhotoView[]; photoRequest?: "" | "pending" | "claimed" };

/** How often the board refreshes while a Bay Scan request is still in progress. */
export const SCAN_REQUEST_POLL_MS = 4000;
export type ScanRequestStatus = "pending" | "claimed" | "scanning" | "done" | "failed" | "expired";
/** One board-triggered Bay Scan. `ro` is the RO the request was created for (empty when the Tech Board button did not pick one). `matchedRo` is where the scan landed. */
export type ScanRequestView = {
  id: number; ro: string; roId: string | null; vin: string | null; status: ScanRequestStatus;
  reason: string; message: string; createdAt: string; codeCount: number | null; vinMismatch: boolean;
  matchedRo: string | null;
  /** Tekmetric attach state of the matched scan: "" | "queued" | "attached" | "failed". */
  tekStatus?: string;
  tekError?: string;
};
export const scanRequestActive = (status: string) => status === "pending" || status === "claimed" || status === "scanning";

/** The request the single Bay Scan button should show: the active one, otherwise the newest. */
export function boardScanRequest<T extends { id: number; status: string }>(requests: T[]): T | null {
  const active = requests.filter((item) => scanRequestActive(item.status)).sort((a, b) => a.id - b.id);
  if (active.length) return active[0];
  return [...requests].sort((a, b) => b.id - a.id)[0] ?? null;
}

const FAILED_REASON: Record<string, string> = {
  no_car_power: "car has no power",
  no_ecu: "no computer found",
  upload_failed: "the scan did not upload",
  vin_mismatch: "VIN does not match this RO",
};

/** Shop wording beside the one Tech Board Bay Scan button. */
export function boardScanStatusText(request: { status: string; ro?: string | null; matchedRo?: string | null; reason?: string; message?: string; tekStatus?: string; tekError?: string }) {
  if (request.status === "pending") return "Requested…";
  if (request.status === "claimed" || request.status === "scanning") return "Scanning…";
  if (request.status === "expired") return "Expired";
  if (request.status === "done") {
    const saved = String(request.matchedRo || request.ro || "").replace(/\D/g, "");
    if (!saved) return "Done — no matching RO, sent to Unmatched";
    if (request.tekStatus === "attached") return `Matched to RO ${saved}, attached to Tekmetric`;
    if (request.tekStatus === "failed") return tekAttachLabel("failed", request.tekError || "");
    return `Matched to RO ${saved}, queued for Tekmetric`;
  }
  if (request.status === "failed") return failedStatusText(request);
  return "";
}

/** Short label kept for an RO-bound request. The board button uses boardScanStatusText. */
export function scanRequestCardText(request: { status: string; reason?: string; message?: string }) {
  if (request.status === "pending") return "Requested…";
  if (request.status === "claimed" || request.status === "scanning") return "Scanning…";
  if (request.status === "done") return "Done";
  if (request.status === "expired") return "Expired";
  if (request.status === "failed") return failedStatusText(request);
  return "";
}

function failedStatusText(request: { reason?: string; message?: string }) {
  const reason = String(request.reason || "").trim().toLowerCase();
  if (reason === "no_dongle") return "Failed: dongle not found";
  const plain = FAILED_REASON[reason] || String(request.message || "").trim() || reason.replace(/_/g, " ");
  return plain ? `Failed: ${plain}` : "Failed";
}

/** Shop wording for the ticket drawer. "Dongle" here is the Bay Scan dongle. */
export function scanRequestStatusText(request: { status: string; reason?: string; message?: string; codeCount?: number | null; vinMismatch?: boolean }) {
  if (request.status === "pending") return "Waiting for the Mac";
  if (request.status === "claimed" || request.status === "scanning") return "Scanning";
  if (request.status === "expired") return "Expired";
  if (request.status === "done") {
    const count = request.codeCount;
    const base = count == null ? "Done" : count === 0 ? "Done · no codes" : count === 1 ? "Done · 1 code" : `Done · ${count} codes`;
    return request.vinMismatch ? `${base} · VIN does not match this RO` : base;
  }
  if (request.status === "failed") {
    const reason = String(request.reason || "").trim().toLowerCase();
    if (reason === "no_dongle") return "Dongle not found";
    const plain = FAILED_REASON[reason] || String(request.message || "").trim() || reason.replace(/_/g, " ");
    return plain ? `Failed: ${plain}` : "Failed";
  }
  return "";
}

/** Status text for the Tech Board. Empty when the scan has not been queued for Tekmetric yet. */
export function tekAttachLabel(status: string, error = "") {
  if (status === "attached") return "Attached to Tekmetric";
  if (status === "failed") return `Failed: ${error.trim() || "could not attach"}`;
  if (status === "queued") return error.trim() ? `Queued for Tekmetric — last error: ${error.trim()}` : "Queued for Tekmetric";
  return "";
}

/** Readiness from the Pi may be a string or a monitor object. Never render "[object Object]". */
export function formatReadiness(value: unknown, max = 300): string {
  const text = readinessParts(value, 0).replace(/\s+/g, " ").trim().slice(0, max);
  return text === "[object Object]" ? "" : text;
}

function readinessParts(value: unknown, depth: number): string {
  if (value == null || depth > 3) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value).trim();
  if (Array.isArray(value)) return value.map((item) => readinessParts(item, depth + 1)).filter(Boolean).join("; ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).map(([key, item]) => {
      const inner = readinessParts(item, depth + 1);
      if (!inner) return "";
      return item && typeof item === "object" ? `${key} (${inner})` : `${key}: ${inner}`;
    }).filter(Boolean).join("; ");
  }
  return "";
}

function codeStatus(value: unknown) {
  const raw = String(value ?? "stored").trim().toLowerCase().slice(0, 40);
  return raw || "stored";
}

/** Older Pi builds put " (no response)" on the end of the name of a silent safety module. */
const NO_ANSWER_NAME = /\s*\(no response\)\s*$/i;

/**
 * One rule for every place a module is shown. Codes win (a module with codes answered). Then an explicit `status` from the Pi,
 * then notEquipped / responded flags, then the old "(no response)" name suffix. Only a module that answered with zero codes
 * is "answered"; a module with no information at all is "" (legacy rows).
 */
export function moduleStatus(raw: { status?: unknown; responded?: unknown; notEquipped?: unknown; name?: unknown }, codes: unknown[] = []): ModuleStatus {
  if (codes.length) return "answered";
  const word = String(raw.status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (/^(not_equipped|absent|not_present|not_installed)$/.test(word)) return "not_equipped";
  if (/^(no_response|silent|no_reply|timeout|no_answer)$/.test(word)) return "no_response";
  if (/^(answered|responded|ok)$/.test(word)) return "answered";
  if (raw.notEquipped === true) return "not_equipped";
  if (raw.responded === false) return "no_response";
  if (NO_ANSWER_NAME.test(String(raw.name ?? ""))) return "no_response";
  if (raw.responded === true) return "answered";
  return "";
}

/** The words shown for a module that has no codes. Only an answered module reads "No codes". */
export function emptyModuleLabel(module: { status?: ModuleStatus }): "No response" | "Not equipped" | "No codes" {
  if (module.status === "no_response") return "No response";
  if (module.status === "not_equipped") return "Not equipped";
  return "No codes";
}

/** Module name for display: the label already says "No response", so drop the old name suffix. */
export function moduleDisplayName(module: { name: string; status?: ModuleStatus }): string {
  const name = module.name || "Module";
  return module.status === "no_response" ? (name.replace(NO_ANSWER_NAME, "") || "Module") : name;
}

const hexAddr = (value: string) => value.toUpperCase().replace(/[^A-F0-9]/g, "");

function isGenericObd(module: ScanModule) {
  const name = module.name.toUpperCase();
  const obd = /OBD\s*-?\s*II/.test(name) || /\bOBDII\b/.test(name);
  const addr = hexAddr(module.addr) || hexAddr(module.name);
  return obd && addr.endsWith("7E8");
}

function isPowertrain(module: ScanModule) {
  if (!/\b(ECM|PCM)\b/i.test(module.name)) return false;
  const addr = hexAddr(module.addr) || hexAddr(module.name);
  return addr.endsWith("7E0") || addr.endsWith("7E8");
}

const codeKey = (codes: ScanCode[]) => [...codes].map((code) => `${code.code}|${code.status}`).sort().join(";");

/**
 * The Pi sometimes reports the same powertrain module twice: a generic "OBD-II" at 7E8 and the ECM/PCM at 7E0 or 7E8.
 * When the code lists match, keep the named ECM/PCM and drop the generic duplicate.
 */
export function mergeDuplicateModules(modules: ScanModule[]): ScanModule[] {
  const drop = new Set<number>();
  modules.forEach((generic, index) => {
    if (drop.has(index) || !isGenericObd(generic)) return;
    const match = modules.findIndex((other, otherIndex) => otherIndex !== index && !drop.has(otherIndex) && isPowertrain(other) && codeKey(other.codes) === codeKey(generic.codes));
    if (match < 0) return;
    const kept = modules[match];
    kept.codes = kept.codes.map((code) => {
      if (code.desc) return code;
      const fromGeneric = generic.codes.find((item) => item.code === code.code && item.status === code.status && item.desc);
      return fromGeneric ? { ...code, desc: fromGeneric.desc } : code;
    });
    drop.add(index);
  });
  return modules.filter((_, index) => !drop.has(index));
}

export function parseScan(body: Record<string, unknown>, headerDevice = ""): BayScan | { error: string } {
  const deviceId = s(headerDevice || body.deviceId, 40);
  if (!deviceId) return { error: "deviceId is required" };
  const vin = normalizeVin(body.vin);
  // A missing VIN is saved unmatched. A non-empty VIN that is not 17 valid characters is still rejected.
  if (vin && !validVin(vin)) return { error: "vin must be a 17-character VIN" };
  const modules = mergeDuplicateModules((Array.isArray(body.modules) ? body.modules : []).slice(0, 80).map((item) => {
    const m = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const codes = (Array.isArray(m.codes) ? m.codes : []).slice(0, 60).map((c) => {
      const row = (c && typeof c === "object" ? c : { code: c }) as Record<string, unknown>;
      return { code: normalizeDtcs(row.code)[0] ?? "", status: codeStatus(row.status), desc: s(row.desc ?? row.description, 200) };
    }).filter((c) => c.code);
    return { name: s(m.name, 60) || "Module", addr: s(m.addr ?? m.address, 20), codes, status: moduleStatus(m, codes) };
  }));
  const odo = Number(body.odometer); const bat = Number(body.battery);
  const scannedAt = s(body.scannedAt, 40);
  return { deviceId, vin, odometer: body.odometer === undefined || body.odometer === null || !Number.isFinite(odo) ? null : Math.max(0, Math.round(odo)),
    protocol: s(body.protocol, 60), scannedAt: scannedAt && !Number.isNaN(Date.parse(scannedAt)) ? scannedAt : new Date().toISOString(),
    battery: body.battery === undefined || body.battery === null || !Number.isFinite(bat) ? null : Math.max(0, Math.min(100, Math.round(bat))),
    modules, milOn: Boolean(body.milOn), readinessSummary: formatReadiness(body.readinessSummary ?? body.readiness),
    ...(parseDiscovery(body.discovery) ? { discovery: parseDiscovery(body.discovery) } : {}) };
}

/** Older rows may predate per-module status / object readiness. Display stays readable either way. */
export function normalizeStoredScan(value: unknown): BayScan {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<BayScan> & { readiness?: unknown };
  const modules = mergeDuplicateModules((Array.isArray(raw.modules) ? raw.modules : []).slice(0, 80).map((item) => {
    const module = (item && typeof item === "object" ? item : {}) as Partial<ScanModule>;
    const codes = (Array.isArray(module.codes) ? module.codes : []).slice(0, 60).map((code) => {
      const row = (code && typeof code === "object" ? code : { code }) as Partial<ScanCode> & { description?: string };
      const status = String(row.status || "stored").trim().toLowerCase().slice(0, 40) || "stored";
      return { code: normalizeDtcs(row.code)[0] ?? "", status, desc: s(row.desc || row.description, 200) };
    }).filter((code) => code.code);
    return { name: s(module.name, 60) || "Module", addr: s(module.addr, 20), codes, status: moduleStatus(module as Record<string, unknown>, codes) };
  }));
  const odo = Number(raw.odometer);
  return {
    deviceId: s(raw.deviceId, 40), vin: normalizeVin(raw.vin),
    odometer: raw.odometer === undefined || raw.odometer === null || !Number.isFinite(odo) ? null : Math.max(0, Math.round(odo)),
    protocol: s(raw.protocol, 60), scannedAt: s(raw.scannedAt, 40), battery: raw.battery ?? null,
    modules, milOn: Boolean(raw.milOn), readinessSummary: formatReadiness(raw.readinessSummary ?? raw.readiness),
    ...(parseDiscovery(raw.discovery) ? { discovery: parseDiscovery(raw.discovery) } : {}),
  };
}

/** Unique codes across modules (board check-in codes). */
export const scanCodes = (scan: Pick<BayScan, "modules">) => normalizeDtcs(scan.modules.flatMap((m) => m.codes.map((c) => c.code)));

/** Bot GET list of scans still waiting for a writer. A missing VIN is null, not an empty string. */
export function botUnmatchedScans(scans: { id: number; receivedAt: string; vin: string; scan: Pick<BayScan, "modules">; photos?: unknown[] }[]) {
  return scans.map((item) => {
    const vin = normalizeVin(item.vin);
    return {
      id: item.id,
      time: item.receivedAt,
      vin: validVin(vin) ? vin : null,
      codeCount: scanCodes(item.scan).length,
      photoCount: Array.isArray(item.photos) ? item.photos.length : 0,
    };
  });
}

/** Check-in notes text: label + per-module codes with status. */
export function scanNotes(scan: BayScan) {
  const lines = [`${BAYSCAN_LABEL} · Bay Scan ${scan.deviceId} · ${scan.scannedAt}`, `VIN ${validVin(scan.vin) ? scan.vin : "unreadable"}${scan.odometer !== null ? ` · ${scan.odometer} mi` : ""}${scan.protocol ? ` · ${scan.protocol}` : ""} · MIL ${scan.milOn ? "ON" : "off"}`];
  for (const m of scan.modules) lines.push(m.codes.length
    ? `${m.name}${m.addr ? ` (${m.addr})` : ""}: ${m.codes.map((c) => `${c.code} ${c.status}${c.desc ? ` – ${c.desc}` : ""}`).join("; ")}`
    : `${moduleDisplayName(m)}${m.addr ? ` (${m.addr})` : ""}: ${emptyModuleLabel(m)}`);
  if (scan.readinessSummary) lines.push(`Readiness: ${scan.readinessSummary}`);
  return lines.join("\n").slice(0, 2000);
}

export type OpenRo = { ro: string; customer: string; vehicle: string; vin?: string; section?: string; status?: string; posted?: boolean; detailUrl?: string; ageDays?: number };
/** Open = not closed / posted / paid. */
export const isOpenRo = (ro: OpenRo) => !ro.posted && !/closed|posted|paid/i.test(`${ro.status ?? ""} ${ro.section ?? ""}`);

/** VIN → open ROs. Synced (reader/Tekmetric) VIN first; a writer-entered VIN overrides it for that RO. */
export function matchVin(vin: string, ros: OpenRo[], writerVins: Map<string, string>) {
  return matchScanVin(vin, ros, writerVins).matches;
}

/**
 * v1.6.19: full-VIN match first. Only when no open RO has the full VIN, fall back to the last 6 (serial) against
 * known VINs (catches one mis-read character) and against RO vehicle text — accepted only if exactly one RO fits.
 * `unknownVin` = open ROs with no VIN yet (reader hasn't read it) so the writer list can say so.
 */
export function matchScanVin(vin: string, ros: OpenRo[], writerVins: Map<string, string>) {
  const target = normalizeVin(vin);
  const open = ros.filter(isOpenRo);
  const known = (ro: OpenRo) => normalizeVin(writerVins.get(ro.ro) || ro.vin);
  if (!target || !validVin(target)) return { matches: [] as OpenRo[], by: "none" as const, unknownVin: 0 };
  const full = open.filter((ro) => known(ro) === target);
  const unknownVin = open.filter((ro) => !validVin(known(ro))).length;
  if (full.length) return { matches: full, by: "vin" as const, unknownVin };
  const last6 = target.slice(-6);
  const partial = open.filter((ro) => { const k = known(ro); return k ? k.slice(-6) === last6 : normalizeVin(ro.vehicle).includes(last6); });
  return partial.length === 1 ? { matches: partial, by: "last6" as const, unknownVin } : { matches: [] as OpenRo[], by: "none" as const, unknownVin };
}

/** Device screen reply. */
export function scanReply(match: OpenRo | null, scanId: number) {
  const last = (name: string) => name.trim().split(/\s+/).pop() || "";
  return match
    ? { matched: true, ro: match.ro, customer: match.customer, vehicle: match.vehicle, scanId, display: `RO ${match.ro} – ${last(match.customer)}`.trim() }
    : { matched: false, ro: null, customer: null, vehicle: null, scanId, display: "Unmatched – pick on board" };
}
