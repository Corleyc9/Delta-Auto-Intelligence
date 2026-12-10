import { readerActor } from "@/app/payroll/access";
import { payWeekContaining } from "@/app/payroll/engine";
import { guardBot, guardUi, openDb } from "@/app/payroll/guard";
import { mergeTowbookCalls, readSettings, type Sql } from "@/app/payroll/store";
import type { PayrollActor } from "@/app/payroll/access";
import { rowsFromXlsx } from "@/app/payroll/xlsx";
import { callAnalysisCalls, isCallAnalysis, parseCsv, towbookCalls, type TowbookRow } from "@/app/payroll/towbook";

function readerAllowed(request: Request, env: Record<string, unknown>) {
  const expected = typeof env.READER_API_KEY === "string" ? env.READER_API_KEY : "";
  return Boolean(expected) && request.headers.get("x-reader-key") === expected;
}

async function accept(request: Request): Promise<{ error: Response } | { db: Sql; actor: PayrollActor }> {
  const opened = await openDb();
  if (readerAllowed(request, opened.env)) return { db: opened.db, actor: readerActor() };
  if (request.headers.get("authorization")) {
    const bot = await guardBot(request);
    if ("error" in bot) return bot;
    return { db: bot.db, actor: bot.actor };
  }
  const ui = await guardUi();
  if ("error" in ui) return ui;
  return { db: ui.db, actor: ui.actor };
}

export async function POST(request: Request) {
  const guard = await accept(request);
  if ("error" in guard) return guard.error;
  const contentType = request.headers.get("content-type") || "";
  let rows: TowbookRow[] = [];
  if (contentType.includes("spreadsheet") || contentType.includes("sheet")) {
    rows = rowsFromXlsx(new Uint8Array(await request.arrayBuffer()));
  } else if (contentType.includes("text/csv") || contentType.includes("text/plain")) {
    rows = parseCsv(await request.text());
  } else {
    const body = await request.json() as { rows?: TowbookRow[]; csv?: string };
    rows = Array.isArray(body.rows) ? body.rows : parseCsv(String(body.csv || ""));
  }
  if (!rows.length) return Response.json({ error: "No Towbook rows. Upload Call Analysis (.xlsx) or a CSV export." }, { status: 400 });
  const settings = await readSettings(guard.db);
  const weekOf = (date: string) => payWeekContaining(date, settings.weekStartDay).start;
  const imported = isCallAnalysis(rows) ? callAnalysisCalls(rows, settings, weekOf) : towbookCalls(rows, settings, weekOf);
  if (!imported.calls.length) return Response.json({ error: "No calls matched a payroll driver", skipped: imported.skipped }, { status: 400 });
  await mergeTowbookCalls(guard.db, imported.calls, guard.actor);
  return Response.json({ ok: true, imported: imported.calls.length, skipped: imported.skipped }, { status: 201 });
}
