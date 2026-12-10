import { unzipSync } from "fflate";
import type { TowbookRow } from "./towbook.ts";

/** Towbook prefixes SpreadsheetML tags (`<x:row>`, `<x:si>`). Office files usually do not. Drop the prefix on the tag name only. */
function stripTagPrefixes(xml: string): string {
  return xml.replace(/<(\/?)(?:[A-Za-z_][\w.-]*):/g, "<$1");
}

function textOf(xml: string, tag: string): string[] {
  const values: string[] = [];
  const pattern = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(stripTagPrefixes(xml)))) values.push(decodeXml(match[1].replace(/<[^>]+>/g, "")));
  return values;
}

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function columnIndex(cell: string): number {
  const letters = /^[A-Z]+/.exec(cell)?.[0] || "A";
  let index = 0;
  for (const char of letters) index = index * 26 + char.charCodeAt(0) - 64;
  return index - 1;
}

function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  const source = stripTagPrefixes(xml);
  const rowPattern = /<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowPattern.exec(source))) {
    const line: string[] = [];
    const cellPattern = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellPattern.exec(rowMatch[2]))) {
      const ref = /r="([A-Z]+\d+)"/.exec(cellMatch[1])?.[1] || "";
      const type = /t="([^"]+)"/.exec(cellMatch[1])?.[1] || "";
      const inline = /<t[^>]*>([\s\S]*?)<\/t>/.exec(cellMatch[2])?.[1];
      const value = /<v>([\s\S]*?)<\/v>/.exec(cellMatch[2])?.[1] ?? "";
      let text = inline != null ? decodeXml(inline) : decodeXml(value);
      if (type === "s") text = shared[Number(value)] ?? "";
      const index = ref ? columnIndex(ref) : line.length;
      line[index] = text;
    }
    rows[Number(rowMatch[1]) - 1] = line.map((cell) => cell ?? "");
  }
  return rows.filter((row) => row?.some((cell) => cell.trim()));
}

function workbookSheets(files: Record<string, Uint8Array>): Array<{ name: string; path: string }> {
  const decoder = new TextDecoder();
  const workbook = stripTagPrefixes(decoder.decode(files["xl/workbook.xml"] || new Uint8Array()));
  const rels = stripTagPrefixes(decoder.decode(files["xl/_rels/workbook.xml.rels"] || new Uint8Array()));
  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /(?:^|\s)Id="([^"]+)"/.exec(match[1])?.[1];
    const target = /(?:^|\s)Target="([^"]+)"/.exec(match[1])?.[1];
    if (id && target) targets.set(id, target);
  }
  const sheets: Array<{ name: string; path: string }> = [];
  for (const match of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = /(?:^|\s)name="([^"]+)"/.exec(match[1])?.[1];
    const id = /r:id="([^"]+)"/.exec(match[1])?.[1];
    if (!name || !id) continue;
    const target = targets.get(id) || "";
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    sheets.push({ name: decodeXml(name), path });
  }
  return sheets;
}

/** Read the Export sheet of a Towbook Call Analysis workbook into header rows. */
export function rowsFromXlsx(bytes: Uint8Array): TowbookRow[] {
  const files = unzipSync(bytes);
  const decoded: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) decoded[name] = data;
  const sheets = workbookSheets(decoded);
  const chosen = sheets.find((sheet) => sheet.name.toLowerCase() === "export") || sheets[0];
  if (!chosen || !decoded[chosen.path]) return [];
  const sharedXml = new TextDecoder().decode(decoded["xl/sharedStrings.xml"] || new Uint8Array());
  const shared = textOf(sharedXml, "si");
  const grid = sheetRows(new TextDecoder().decode(decoded[chosen.path]), shared);
  const headerIndex = grid.findIndex((row) => row.some((cell) => cell.trim() === "Call Number"));
  if (headerIndex < 0) return [];
  const headers = grid[headerIndex].map((cell) => cell.trim());
  return grid.slice(headerIndex + 1).map((row) => {
    const record: TowbookRow = {};
    headers.forEach((header, index) => { if (header) record[header] = row[index] ?? ""; });
    return record;
  }).filter((row) => Object.values(row).some((value) => value.trim()));
}
