import type { TowCall } from "./engine.ts";
import type { DriverPlan } from "./types.ts";

export type ReconciliationFlag = {
  driverId: string;
  driverName: string;
  code: "sheet_only" | "towbook_only" | "no_call_with_calls";
  message: string;
};

function callKey(call: TowCall): string {
  return call.externalId || `${call.entryDate}|${call.description.toLowerCase()}|${Math.round((call.ticketTotal || 0) * 100)}`;
}

function isSheet(call: TowCall): boolean {
  return call.source !== "towbook" && call.kind === "call";
}

/** Compare paper-sheet entries with Towbook calls for one pay week. */
export function reconcileTows(calls: TowCall[], drivers: DriverPlan[]): ReconciliationFlag[] {
  const flags: ReconciliationFlag[] = [];
  for (const driver of drivers) {
    const mine = calls.filter((call) => call.driverId === driver.id);
    const sheet = mine.filter(isSheet);
    const imported = mine.filter((call) => call.source === "towbook" && call.kind === "call");
    const importedKeys = new Set(imported.map(callKey));
    const sheetKeys = new Set(sheet.map((call) => call.externalId).filter(Boolean) as string[]);
    for (const call of sheet) {
      const matched = (call.externalId && importedKeys.has(call.externalId))
        || imported.some((item) => item.entryDate === call.entryDate && Math.abs((item.ticketTotal || 0) - (call.ticketTotal || 0)) < 1);
      if (!matched) {
        flags.push({
          driverId: driver.id,
          driverName: driver.name,
          code: "sheet_only",
          message: `${driver.name} sheet has ${call.entryDate} ${call.description || "a call"} and Towbook does not.`,
        });
      }
    }
    for (const call of imported) {
      const matched = (call.externalId && sheetKeys.has(call.externalId))
        || sheet.some((item) => item.entryDate === call.entryDate && Math.abs((item.ticketTotal || 0) - (call.ticketTotal || 0)) < 1);
      if (!matched) {
        flags.push({
          driverId: driver.id,
          driverName: driver.name,
          code: "towbook_only",
          message: `${driver.name} Towbook call ${call.externalId || call.description} on ${call.entryDate} is not on the sheet.`,
        });
      }
    }
    const quietNights = mine.filter((call) => call.kind === "no_call_night");
    for (const night of quietNights) {
      const callsThatNight = imported.filter((call) => call.entryDate === night.entryDate);
      if (callsThatNight.length) {
        flags.push({
          driverId: driver.id,
          driverName: driver.name,
          code: "no_call_with_calls",
          message: `${driver.name} claimed a no-call night on ${night.entryDate}, and Towbook has ${callsThatNight.length} call${callsThatNight.length === 1 ? "" : "s"} that day.`,
        });
      }
    }
  }
  return flags;
}
