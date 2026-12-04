// v1.6.43: a module that did not answer reads "No response", one confirmed absent reads "Not equipped",
// and only a module that answered with zero codes reads "No codes".
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { emptyModuleLabel, moduleDisplayName, moduleStatus, normalizeStoredScan, parseScan, scanNotes } from "../app/tech-board/bayscan.ts";
import { buildReport, renderBrandedPdf, reportDocumentHtml, reportLines } from "../app/tech-board/bayscan-report.ts";

const src = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const VIN = "1FMJU1JT0KEL12345";
const body = (modules, extra = {}) => ({ deviceId: "bay1", vin: VIN, scannedAt: "2026-12-03T17:00:00Z", modules, ...extra });
const MODS = [
  { name: "PCM", addr: "7E0", responded: true, status: "answered", codes: [] },
  { name: "RCM/Airbag (no response)", addr: "737", responded: false, codes: [] },
  { name: "ABS", addr: "760", responded: false, status: "no_response", codes: [] },
  { name: "TRM", addr: "791", responded: false, status: "not_equipped", codes: [] },
  { name: "BCM", addr: "726", responded: true, codes: [{ code: "B1342", status: "confirmed" }] },
  { name: "IPC", addr: "720", responded: false, codes: [] },
  { name: "HVAC", addr: "733", codes: [] },
];

test("build is v1.6.43 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[3-9]|[5-9]\d)$/);
});

test("the board keeps what the Pi says each module did", () => {
  const scan = parseScan(body(MODS), "bay1");
  assert.deepEqual(scan.modules.map((m) => m.status), ["answered", "no_response", "no_response", "not_equipped", "answered", "no_response", ""]);
  assert.deepEqual(scan.modules.map((m) => emptyModuleLabel(m)), ["No codes", "No response", "No response", "Not equipped", "No codes", "No response", "No codes"]);
});

test("status wording from the Pi is read forgivingly, codes always win, a bare name suffix still counts", () => {
  assert.equal(moduleStatus({ status: "Not equipped" }), "not_equipped");
  assert.equal(moduleStatus({ status: "no-response" }), "no_response");
  assert.equal(moduleStatus({ notEquipped: true }), "not_equipped");
  assert.equal(moduleStatus({ responded: false }), "no_response");
  assert.equal(moduleStatus({ name: "RCM (No Response)" }), "no_response");
  assert.equal(moduleStatus({ responded: true }), "answered");
  assert.equal(moduleStatus({}), "");
  assert.equal(moduleStatus({ status: "no_response", responded: false }, [{ code: "B1342" }]), "answered");
});

test("a silent module's name loses the old suffix so it is not said twice", () => {
  const [, rcm] = parseScan(body(MODS), "bay1").modules;
  assert.equal(moduleDisplayName(rcm), "RCM/Airbag");
  assert.equal(moduleDisplayName({ name: "PCM", status: "answered" }), "PCM");
});

test("stored scans keep the status, and old stored rows fall back to the name suffix then to No codes", () => {
  const stored = JSON.parse(JSON.stringify(parseScan(body(MODS), "bay1")));
  assert.deepEqual(normalizeStoredScan(stored).modules.map((m) => m.status), ["answered", "no_response", "no_response", "not_equipped", "answered", "no_response", ""]);
  const old = normalizeStoredScan({ modules: [{ name: "RCM (no response)", addr: "737", codes: [] }, { name: "PCM", addr: "7E0", codes: [] }] });
  assert.deepEqual(old.modules.map((m) => emptyModuleLabel(m)), ["No response", "No codes"]);
});

test("the discovery summary from the Pi is kept and bounded", () => {
  const scan = parseScan(body(MODS, { discovery: { method: "functional 7DF + physical", ms: 3120.4, present: ["7E0", "726"], unlisted: ["7A9"] } }), "bay1");
  assert.deepEqual(scan.discovery, { method: "functional 7DF + physical", ms: 3120, present: ["7E0", "726"], unlisted: ["7A9"] });
  assert.equal(parseScan(body(MODS), "bay1").discovery, undefined);
  assert.deepEqual(normalizeStoredScan(JSON.parse(JSON.stringify(scan))).discovery, scan.discovery);
});

test("check-in notes, the report text, the HTML, and the PDF all use the same three words", () => {
  const scan = parseScan(body(MODS), "bay1");
  const notes = scanNotes(scan);
  assert.match(notes, /^PCM \(7E0\): No codes$/m);
  assert.match(notes, /^RCM\/Airbag \(737\): No response$/m);
  assert.match(notes, /^TRM \(791\): Not equipped$/m);
  const report = buildReport(scan, { ro: "38836" });
  const lines = reportLines(report).join("\n");
  assert.match(lines, /RCM\/Airbag\s+737\n  No response/);
  assert.match(lines, /TRM\s+791\n  Not equipped/);
  assert.match(lines, /PCM\s+7E0\n  No codes/);
  assert.doesNotMatch(lines, /\(no response\)/i);
  const html = reportDocumentHtml(report);
  assert.match(html, /<td>No response<\/td>/);
  assert.match(html, /<td>Not equipped<\/td>/);
  assert.match(html, /<td>No codes<\/td>/);
  const pdf = Buffer.from(renderBrandedPdf(report)).toString("latin1");
  assert.match(pdf, /\(No response\)/);
  assert.match(pdf, /\(Not equipped\)/);
  assert.match(pdf, /\(No codes\)/);
});

test("the ticket drawer and the printable page read the label from one place", () => {
  assert.match(src("../app/tech-board/DtcBox.tsx"), /emptyModuleLabel\(module\)/);
  assert.match(src("../app/bayscan/report/[scanId]/page.tsx"), /emptyModuleLabel\(module\)/);
  assert.doesNotMatch(src("../app/tech-board/DtcBox.tsx"), />No codes</);
  assert.doesNotMatch(src("../app/bayscan/report/[scanId]/page.tsx"), />No codes</);
});
