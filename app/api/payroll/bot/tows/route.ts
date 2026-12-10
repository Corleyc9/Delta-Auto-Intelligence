import { centralCalendarDay } from "@/app/lib/calendar";
import { findPerson, payWeekContaining, writeAllowed } from "@/app/payroll/engine";
import { guardBot, weekParam } from "@/app/payroll/guard";
import { parseCalls } from "@/app/payroll/mutate";
import { readSettings, readTows, readWeek, replaceBatch } from "@/app/payroll/store";

export async function GET(request: Request) {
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
}

export async function POST(request: Request) {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const body = await request.json() as Record<string, unknown>;
  const settings = await readSettings(guard.db);
  const date = String(body.week || body.weekStart || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  const driver = findPerson(settings.drivers, String(body.driver || body.driverId || ""));
  if (!driver) return Response.json({ error: "Unknown driver" }, { status: 400 });
  const batchId = String(body.batchId || body.sheetId || "").trim();
  if (!batchId) return Response.json({ error: "batchId (or sheetId) is required so a re-send replaces the sheet instead of duplicating it" }, { status: 400 });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  const week = await readWeek(guard.db, weekStart);
  const blocked = writeAllowed(week, Boolean(body.unlock));
  if (blocked) return Response.json({ error: blocked }, { status: 409 });
  const parsed = parseCalls(body.entries, weekStart, driver.id, batchId);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  await replaceBatch(guard.db, weekStart, driver.id, batchId, parsed.calls, guard.actor);
  const entries = await readTows(guard.db, weekStart, driver.id);
  return Response.json({ ok: true, weekStart, driver: driver.id, batchId, entries });
}
