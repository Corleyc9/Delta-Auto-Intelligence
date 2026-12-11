import { centralCalendarDay } from "@/app/lib/calendar";
import { findPerson, payWeekContaining, writeAllowed } from "@/app/payroll/engine";
import { botFailure, guardBot, weekParam } from "@/app/payroll/guard";
import { isInvoiceFeePatch, parseCalls, parseInvoiceFees } from "@/app/payroll/mutate";
import { readSettings, readTows, readWeek, replaceBatch, saveInvoiceFees } from "@/app/payroll/store";

export async function GET(request: Request) {
  try {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const url = new URL(request.url);
  const settings = await readSettings(guard.db);
  const weekStart = payWeekContaining(weekParam(url, centralCalendarDay()), settings.weekStartDay).start;
  const driver = url.searchParams.get("driver")
    ? findPerson(settings.drivers, url.searchParams.get("driver") || "")
    : undefined;
  if (url.searchParams.get("driver") && !driver) return Response.json({ error: "Unknown driver" }, { status: 400 });
  const entries = await readTows(guard.db, weekStart, driver?.id ?? "");
  return Response.json({ weekStart, driver: driver?.id ?? null, entries });
  } catch (error) {
    return botFailure(error);
  }
}

export async function POST(request: Request) {
  try {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const body = await request.json() as Record<string, unknown>;
  const settings = await readSettings(guard.db);
  const date = String(body.week || body.weekStart || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  if (isInvoiceFeePatch(body.entries)) {
    const week = await readWeek(guard.db, weekStart);
    const blocked = writeAllowed(week, Boolean(body.unlock));
    if (blocked) return Response.json({ error: blocked }, { status: 409 });
    const parsed = parseInvoiceFees(body.entries);
    if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
    const saved = await saveInvoiceFees(guard.db, weekStart, parsed.patches, guard.actor);
    const entries = await readTows(guard.db, weekStart);
    if (saved.missing.length && saved.missing.length === parsed.patches.length) {
      return Response.json({ error: "No imported call matched those call numbers", missing: saved.missing }, { status: 404 });
    }
    return Response.json({ ok: true, weekStart, missing: saved.missing, entries });
  }
  const driver = findPerson(settings.drivers, String(body.driver || body.driverId || ""));
  if (!driver) return Response.json({ error: "Unknown driver" }, { status: 400 });
  const batchId = String(body.batchId || body.sheetId || "").trim();
  if (!batchId) return Response.json({ error: "batchId (or sheetId) is required so a re-send replaces the sheet instead of duplicating it" }, { status: 400 });
  const week = await readWeek(guard.db, weekStart);
  const blocked = writeAllowed(week, Boolean(body.unlock));
  if (blocked) return Response.json({ error: blocked }, { status: 409 });
  const parsed = parseCalls(body.entries, weekStart, driver.id, batchId);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  await replaceBatch(guard.db, weekStart, driver.id, batchId, parsed.calls, guard.actor);
  const entries = await readTows(guard.db, weekStart, driver.id);
  return Response.json({ ok: true, weekStart, driver: driver.id, batchId, entries });
  } catch (error) {
    return botFailure(error);
  }
}
