import { guardUi } from "@/app/payroll/guard";
import { readSettings, writeEmployeeCash, writeSettings, mergeSettings } from "@/app/payroll/store";
import type { PayrollSettings } from "@/app/payroll/types";

export async function GET() {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  return Response.json({ settings: await readSettings(guard.db) });
}

export async function PUT(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const body = await request.json() as { settings?: PayrollSettings };
  if (!body.settings) return Response.json({ error: "settings required" }, { status: 400 });
  const settings = mergeSettings(body.settings);
  const updatedAt = await writeSettings(guard.db, settings, guard.actor);
  await writeEmployeeCash(guard.db, settings);
  return Response.json({ ok: true, updatedAt, settings });
}
