import { centralCalendarDay } from "@/app/lib/calendar";
import { needsInvoiceDetail, payWeekContaining, writeAllowed } from "@/app/payroll/engine";
import { guardUi, weekParam } from "@/app/payroll/guard";
import { payrollFor } from "@/app/payroll/service";
import { normalizeWeek, readSettings, readTows, readWeek, writeWeek, writeWeekCash } from "@/app/payroll/store";

export async function GET(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const settings = await readSettings(guard.db);
  const weekStart = payWeekContaining(weekParam(new URL(request.url), centralCalendarDay()), settings.weekStartDay).start;
  return Response.json(await payrollFor(guard.db, weekStart, settings));
}

export async function PUT(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const body = await request.json() as { weekStart?: string; week?: unknown; unlock?: boolean };
  const settings = await readSettings(guard.db);
  const date = String(body.weekStart || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "weekStart must be YYYY-MM-DD" }, { status: 400 });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  const current = await readWeek(guard.db, weekStart);
  const blocked = writeAllowed(current, Boolean(body.unlock) || !current.locked);
  if (current.locked && blocked) return Response.json({ error: blocked }, { status: 409 });
  const week = normalizeWeek(body.week);
  if (week.locked && !current.locked) {
    const pending = (await readTows(guard.db, weekStart)).filter(needsInvoiceDetail);
    if (pending.length) {
      return Response.json({
        error: `Cannot lock this week. ${pending.length} Towbook call${pending.length === 1 ? "" : "s"} still need invoice detail.`,
        calls: pending.map((call) => call.externalId),
      }, { status: 409 });
    }
  }
  if (current.locked && !body.unlock) week.locked = true;
  const updatedAt = await writeWeek(guard.db, weekStart, week, guard.actor, week.locked ? "lock_week" : "save_week");
  const saved = await payrollFor(guard.db, weekStart, settings);
  await writeWeekCash(guard.db, weekStart, saved.payroll.techs);
  return Response.json({ ok: true, updatedAt, ...saved });
}
