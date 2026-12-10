import { centralCalendarDay } from "@/app/lib/calendar";
import { findPerson, payWeekContaining } from "@/app/payroll/engine";
import { guardUi } from "@/app/payroll/guard";
import { presentRequest, saveRequest } from "@/app/payroll/inbox";
import { listRequests, readSettings, requestFiles } from "@/app/payroll/store";

export async function GET(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const origin = new URL(request.url).origin;
  const rows = await listRequests(guard.db, new URL(request.url).searchParams.get("status") || "all");
  const requests = [];
  for (const row of rows) requests.push(presentRequest(row, await requestFiles(guard.db, row.id), origin));
  return Response.json({ requests });
}

export async function POST(request: Request) {
  const form = await request.formData();
  const guard = await guardUi(String(form.get("submitter") || ""));
  if ("error" in guard) return guard.error;
  const settings = await readSettings(guard.db);
  const type = String(form.get("type") || "note") === "tow_sheet" ? "tow_sheet" : "note";
  const date = String(form.get("week") || centralCalendarDay());
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(date) ? payWeekContaining(date, settings.weekStartDay).start : "";
  const driver = form.get("driver") ? findPerson(settings.drivers, String(form.get("driver"))) : undefined;
  const employee = form.get("employee") ? findPerson([...settings.technicians, ...settings.writers.people, ...settings.drivers], String(form.get("employee"))) : undefined;
  const files = form.getAll("files").filter((item): item is File => item instanceof File && item.size > 0);
  const saved = await saveRequest({
    db: guard.db,
    env: guard.env,
    actor: guard.actor,
    origin: new URL(request.url).origin,
    submitter: String(form.get("submitter") || ""),
    type,
    driverId: driver?.id ?? "",
    employeeId: employee?.id ?? driver?.id ?? "",
    weekStart,
    text: String(form.get("text") || ""),
    files,
  });
  if ("error" in saved) return Response.json({ error: saved.error }, { status: saved.status });
  return Response.json(saved, { status: 201 });
}
