import { centralCalendarDay } from "@/app/lib/calendar";
import { guardBot, weekParam } from "@/app/payroll/guard";
import { employeeList, payrollFor } from "@/app/payroll/service";
import { readSettings } from "@/app/payroll/store";
import { payWeekContaining } from "@/app/payroll/engine";

export async function GET(request: Request) {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const settings = await readSettings(guard.db);
  const today = centralCalendarDay();
  const requested = weekParam(new URL(request.url), today);
  const range = payWeekContaining(requested, settings.weekStartDay);
  const bundle = await payrollFor(guard.db, range.start, settings);
  return Response.json({
    openWeek: { start: bundle.weekStart, end: bundle.weekEnd, due: bundle.due, locked: bundle.locked, finalized: bundle.finalized },
    today,
    employees: employeeList(settings),
  });
}
