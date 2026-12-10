import { centralCalendarDay } from "@/app/lib/calendar";
import { findPerson, payWeekContaining, upsertAdjustments, writeAllowed } from "@/app/payroll/engine";
import { guardBot } from "@/app/payroll/guard";
import { parseAdjustments } from "@/app/payroll/mutate";
import { payrollFor } from "@/app/payroll/service";
import { readSettings, readWeek, writeWeek } from "@/app/payroll/store";

export async function POST(request: Request) {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const body = await request.json() as Record<string, unknown>;
  const settings = await readSettings(guard.db);
  const date = String(body.week || body.weekStart || centralCalendarDay());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  const employee = findPerson(
    [...settings.technicians, ...settings.writers.people, ...settings.drivers],
    String(body.employee || body.employeeId || ""),
  );
  if (!employee) return Response.json({ error: "Unknown employee" }, { status: 400 });
  const parsed = parseAdjustments(body.items ?? body.adjustments, employee.id);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  const week = await readWeek(guard.db, weekStart);
  const blocked = writeAllowed(week, Boolean(body.unlock));
  if (blocked) return Response.json({ error: blocked }, { status: 409 });
  week.adjustments = upsertAdjustments(week.adjustments, parsed.items);
  await writeWeek(guard.db, weekStart, week, guard.actor, "adjust");
  const bundle = await payrollFor(guard.db, weekStart, settings);
  return Response.json({ ok: true, weekStart, employee: employee.id, payroll: bundle.payroll });
}
