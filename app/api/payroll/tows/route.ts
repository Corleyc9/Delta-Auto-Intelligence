import { centralCalendarDay } from "@/app/lib/calendar";
import { findPerson, payWeekContaining, writeAllowed } from "@/app/payroll/engine";
import { guardUi, weekParam } from "@/app/payroll/guard";
import { isInvoiceFeePatch, parseCalls, parseInvoiceFees } from "@/app/payroll/mutate";
import { readSettings, readTows, readWeek, replaceBatch, deleteTow, saveInvoiceFees } from "@/app/payroll/store";

export async function GET(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const settings = await readSettings(guard.db);
  const weekStart = payWeekContaining(weekParam(new URL(request.url), centralCalendarDay()), settings.weekStartDay).start;
  return Response.json({ weekStart, entries: await readTows(guard.db, weekStart) });
}

export async function POST(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const body = await request.json() as Record<string, unknown>;
  const settings = await readSettings(guard.db);
  const date = String(body.week || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  if (isInvoiceFeePatch(body.entries)) {
    const week = await readWeek(guard.db, weekStart);
    const blocked = writeAllowed(week, Boolean(body.unlock));
    if (blocked) return Response.json({ error: blocked }, { status: 409 });
    const parsed = parseInvoiceFees(body.entries);
    if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
    const saved = await saveInvoiceFees(guard.db, weekStart, parsed.patches, guard.actor);
    return Response.json({ ok: true, weekStart, missing: saved.missing, entries: await readTows(guard.db, weekStart) });
  }
  const driver = findPerson(settings.drivers, String(body.driver || ""));
  if (!driver) return Response.json({ error: "Unknown driver" }, { status: 400 });
  const batchId = String(body.batchId || `ui-${crypto.randomUUID()}`);
  const week = await readWeek(guard.db, weekStart);
  const blocked = writeAllowed(week, Boolean(body.unlock));
  if (blocked) return Response.json({ error: blocked }, { status: 409 });
  const parsed = parseCalls(body.entries, weekStart, driver.id, batchId, "manual");
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  await replaceBatch(guard.db, weekStart, driver.id, batchId, parsed.calls, guard.actor);
  return Response.json({ ok: true, weekStart, entries: await readTows(guard.db, weekStart, driver.id) });
}

export async function DELETE(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const url = new URL(request.url);
  const id = url.searchParams.get("id") || "";
  if (!id) return Response.json({ error: "id required" }, { status: 400 });
  const existing = await guard.db.prepare(`SELECT entry_json FROM payroll_tow_entries WHERE id = ?`).bind(id).first<{ entry_json: string }>();
  if (!existing) return Response.json({ error: "Entry not found" }, { status: 404 });
  const call = JSON.parse(existing.entry_json) as { weekStart: string };
  const week = await readWeek(guard.db, call.weekStart);
  const blocked = writeAllowed(week, url.searchParams.get("unlock") === "true");
  if (blocked) return Response.json({ error: blocked }, { status: 409 });
  const removed = await deleteTow(guard.db, id, guard.actor);
  if (!removed) return Response.json({ error: "Entry not found" }, { status: 404 });
  return Response.json({ ok: true });
}
