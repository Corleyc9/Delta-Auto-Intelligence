import { centralCalendarDay } from "@/app/lib/calendar";
import { payWeekContaining } from "@/app/payroll/engine";
import { guardUi, weekParam } from "@/app/payroll/guard";
import { loadSources } from "@/app/payroll/service";
import { readSettings } from "@/app/payroll/store";

export async function GET(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const settings = await readSettings(guard.db);
  const weekStart = payWeekContaining(weekParam(new URL(request.url), centralCalendarDay()), settings.weekStartDay).start;
  return Response.json({ weekStart, ...(await loadSources(guard.db, weekStart)) });
}
