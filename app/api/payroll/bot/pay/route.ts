import { centralCalendarDay } from "@/app/lib/calendar";
import { payWeekContaining } from "@/app/payroll/engine";
import { botFailure, guardBot, weekParam } from "@/app/payroll/guard";
import { filterPayroll, payrollFor } from "@/app/payroll/service";
import { readSettings } from "@/app/payroll/store";

export async function GET(request: Request) {
  try {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const url = new URL(request.url);
  const settings = await readSettings(guard.db);
  const range = payWeekContaining(weekParam(url, centralCalendarDay()), settings.weekStartDay);
  const bundle = await payrollFor(guard.db, range.start, settings);
  const employee = url.searchParams.get("employee") || "";
  return Response.json({
    weekStart: bundle.weekStart,
    weekEnd: bundle.weekEnd,
    due: bundle.due,
    locked: bundle.locked,
    finalized: bundle.finalized,
    sources: bundle.sources,
    payroll: filterPayroll(bundle, employee),
  });
  } catch (error) {
    return botFailure(error);
  }
}
