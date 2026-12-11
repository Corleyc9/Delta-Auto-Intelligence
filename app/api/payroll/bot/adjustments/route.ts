import { centralCalendarDay } from "@/app/lib/calendar";
import { findPerson, payWeekContaining, upsertAdjustments, writeAllowed } from "@/app/payroll/engine";
import { botFailure, guardBot } from "@/app/payroll/guard";
import { parseAdjustments } from "@/app/payroll/mutate";
import { payrollFor } from "@/app/payroll/service";
import { readSettings, readWeek, writeWeek } from "@/app/payroll/store";

export async function POST(request: Request) {
  try {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const body = await request.json() as Record<string, unknown>;
  const settings = await readSettings(guard.db);
  const date = String(body.week || body.weekStart || centralCalendarDay());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  const rawItems = body.items ?? body.adjustments;
  const listed = Array.isArray(rawItems) ? rawItems : [];
  const writerItems = listed.filter((entry) => String((entry as { kind?: unknown }).kind || "") === "writer_base");
  const otherItems = listed.filter((entry) => String((entry as { kind?: unknown }).kind || "") !== "writer_base");
  const hasWriterField = Object.prototype.hasOwnProperty.call(body, "writerBaseSalaries");
  const hasWriterBases = body.writerBases != null && typeof body.writerBases === "object";
  if (!hasWriterField && !hasWriterBases && writerItems.length === 0 && otherItems.length === 0) {
    return Response.json({ error: "items is required" }, { status: 400 });
  }
  let writerBase: number | null | undefined;
  if (hasWriterField) {
    if (body.writerBaseSalaries === null || body.writerBaseSalaries === "") writerBase = null;
    else {
      const amount = Number(body.writerBaseSalaries);
      if (!Number.isFinite(amount)) return Response.json({ error: "writerBaseSalaries must be a number" }, { status: 400 });
      writerBase = amount;
    }
  }
  for (const entry of writerItems) {
    const amount = (entry as { amount?: unknown }).amount;
    if (amount === null || amount === "") writerBase = null;
    else {
      const parsed = Number(amount);
      if (!Number.isFinite(parsed)) return Response.json({ error: "writer_base amount must be a number" }, { status: 400 });
      writerBase = parsed;
    }
  }
  const week = await readWeek(guard.db, weekStart);
  const blocked = writeAllowed(week, Boolean(body.unlock));
  if (blocked) return Response.json({ error: blocked }, { status: 409 });
  let employeeId: string | null = null;
  if (otherItems.length) {
    const employee = findPerson(
      [...settings.technicians, ...settings.writers.people, ...settings.drivers],
      String(body.employee || body.employeeId || ""),
    );
    if (!employee) return Response.json({ error: "Unknown employee" }, { status: 400 });
    const parsed = parseAdjustments(otherItems, employee.id);
    if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
    week.adjustments = upsertAdjustments(week.adjustments, parsed.items);
    employeeId = employee.id;
  }
  if (writerBase !== undefined) week.writerBaseSalaries = writerBase;
  if (hasWriterBases) {
    const next = { ...week.writerBases };
    for (const [id, raw] of Object.entries(body.writerBases as Record<string, unknown>)) {
      if (raw === null || raw === "") delete next[id];
      else {
        const amount = Number(raw);
        if (!Number.isFinite(amount)) return Response.json({ error: `${id} base must be a number` }, { status: 400 });
        next[id] = amount;
      }
    }
    week.writerBases = next;
  }
  await writeWeek(guard.db, weekStart, week, guard.actor, "adjust");
  const bundle = await payrollFor(guard.db, weekStart, settings);
  return Response.json({ ok: true, weekStart, employee: employeeId, writerBaseSalaries: week.writerBaseSalaries, writerBases: week.writerBases, payroll: bundle.payroll });
  } catch (error) {
    return botFailure(error);
  }
}
