// Bay Scan DTC descriptions. Tables and sources: app/tech-board/dtc-data/README.md.
// A description sent with the scan wins. Nothing in these tables is invented.

import genericTable from "./dtc-data/generic.json" with { type: "json" };
import gmTable from "./dtc-data/gm.json" with { type: "json" };
import fordTable from "./dtc-data/ford.json" with { type: "json" };
import chryslerTable from "./dtc-data/chrysler.json" with { type: "json" };
import ftbTable from "./dtc-data/ftb.json" with { type: "json" };

const generic = genericTable as Record<string, string>;
const gm = gmTable as Record<string, string>;
const ford = fordTable as Record<string, string>;
const chrysler = chryslerTable as Record<string, string>;
const ftb = ftbTable as Record<string, string>;

export const NO_DESCRIPTION = "No description on file";
export const NO_MANUFACTURER_DESCRIPTION = "Manufacturer-specific code, no description on file";

/** Public ISO 3780 / NHTSA world manufacturer identifiers (first three VIN characters). */
const WMI_MAKE: Record<string, "gm" | "ford" | "chrysler"> = {
  "1G1": "gm", "1G2": "gm", "1G3": "gm", "1G4": "gm", "1G6": "gm", "1G8": "gm",
  "1GC": "gm", "1GK": "gm", "1GN": "gm", "1GT": "gm", "1GY": "gm",
  "2G1": "gm", "2G2": "gm", "2G4": "gm", "2GK": "gm", "2GN": "gm",
  "3G1": "gm", "3GC": "gm", "3GK": "gm", "3GN": "gm", "3GT": "gm",
  "KL1": "gm", "KL4": "gm", "KL7": "gm", "KL8": "gm", "6G1": "gm",
  "1FA": "ford", "1FB": "ford", "1FC": "ford", "1FD": "ford", "1FM": "ford", "1FT": "ford", "1ZV": "ford",
  "1LN": "ford", "1ME": "ford", "2FA": "ford", "2FB": "ford", "2FC": "ford", "2FM": "ford", "2FT": "ford",
  "2LN": "ford", "2ME": "ford", "3FA": "ford", "3FE": "ford", "3FM": "ford", "3FT": "ford",
  "4M2": "ford", "5LM": "ford",
  "1B3": "chrysler", "1B4": "chrysler", "1B7": "chrysler", "1C3": "chrysler", "1C4": "chrysler",
  "1C6": "chrysler", "1C8": "chrysler", "1J4": "chrysler", "1J7": "chrysler", "1J8": "chrysler",
  "2B3": "chrysler", "2B4": "chrysler", "2B7": "chrysler", "2C3": "chrysler", "2C4": "chrysler",
  "2C7": "chrysler", "2C8": "chrysler", "3B7": "chrysler", "3C4": "chrysler", "3C6": "chrysler", "3C7": "chrysler",
};

export type DtcMake = "gm" | "ford" | "chrysler" | "";
export type CodeContext = { vin?: string; vehicle?: string };

const CODE = /^([PCBU][0-9A-F]{4})(?:-([0-9A-F]{2}))?$/;

function rangeOf(code: string): "generic" | "maker" | "other" {
  const letter = code[0];
  const first = code[1];
  const second = code[2];
  if (letter === "P") {
    if (first === "0" || first === "2") return "generic";
    if (first === "1") return "maker";
    if (first === "3" && "0123".includes(second)) return "maker";
    if (first === "3" && "456789".includes(second)) return "generic";
    return "other";
  }
  if (letter === "B" || letter === "C" || letter === "U") {
    if (first === "0") return "generic";
    if ("123".includes(first)) return "maker";
  }
  return "other";
}

/** GM, Ford, or Chrysler/Stellantis from the VIN WMI, then from the vehicle make text. */
export function dtcMake(context: CodeContext = {}): DtcMake {
  const vin = String(context.vin || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const fromVin = vin.length >= 3 ? WMI_MAKE[vin.slice(0, 3)] : undefined;
  if (fromVin) return fromVin;
  const vehicle = String(context.vehicle || "");
  if (/\b(chevrolet|chevy|gmc|buick|cadillac)\b/i.test(vehicle)) return "gm";
  if (/\b(ford|lincoln|mercury)\b/i.test(vehicle)) return "ford";
  if (/\b(chrysler|dodge|jeep|ram)\b/i.test(vehicle)) return "chrysler";
  return "";
}

function tableFor(make: DtcMake): Record<string, string> | null {
  if (make === "gm") return gm;
  if (make === "ford") return ford;
  if (make === "chrysler") return chrysler;
  return null;
}

function baseDescription(base: string, context: CodeContext) {
  const range = rangeOf(base);
  if (range === "generic") return generic[base] || NO_DESCRIPTION;
  if (range === "maker") return tableFor(dtcMake(context))?.[base] || NO_MANUFACTURER_DESCRIPTION;
  return NO_DESCRIPTION;
}

/**
 * Description for a Bay Scan code.
 * Scanner text wins when it is a real sentence. A failure-type suffix (P0123-04) uses the base code
 * and, when the suffix is a published ISO 14229 failure type, adds that name.
 */
export function codeDescription(code: string, provided = "", context: CodeContext = {}) {
  const normalized = String(code || "").toUpperCase().replace(/\s+/g, "");
  const given = String(provided || "").trim();
  if (given && given !== "-" && given !== "—" && given.toUpperCase().replace(/\s+/g, "") !== normalized) return given;
  const match = CODE.exec(normalized);
  const base = match?.[1] || /^([PCBU][0-9A-F]{4})/.exec(normalized)?.[1] || "";
  if (!base) return NO_DESCRIPTION;
  const text = baseDescription(base, context);
  const failure = match?.[2] ? ftb[match[2]] : "";
  return failure ? `${text} — ${failure}` : text;
}
