import { payWeekContaining } from "@/app/payroll/engine";
import { guardUi, openDb } from "@/app/payroll/guard";
import { readSettings, readShopFinancials, writeShopFinancials } from "@/app/payroll/store";
import { readerActor } from "@/app/payroll/access";
import { audit } from "@/app/payroll/store";

function readerAllowed(request: Request, env: Record<string, unknown>) {
  const expected = typeof env.READER_API_KEY === "string" ? env.READER_API_KEY : "";
  const supplied = request.headers.get("x-reader-key") || "";
  return Boolean(expected) && supplied === expected;
}

export async function GET(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const settings = await readSettings(guard.db);
  const date = new URL(request.url).searchParams.get("week") || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ financials: null });
  const weekStart = payWeekContaining(date, settings.weekStartDay).start;
  return Response.json({ weekStart, financials: await readShopFinancials(guard.db, weekStart) });
}

export async function POST(request: Request) {
  const { env, db } = await openDb();
  if (!readerAllowed(request, env)) return Response.json({ error: "Unauthorized reader" }, { status: 401 });
  const body = await request.json() as Record<string, unknown>;
  const start = String(body.startDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return Response.json({ error: "startDate must be YYYY-MM-DD" }, { status: 400 });
  const settings = await readSettings(db);
  const weekStart = payWeekContaining(start, settings.weekStartDay).start;
  const capturedAt = String(body.capturedAt || new Date().toISOString());
  await writeShopFinancials(db, {
    weekStart,
    endDate: String(body.endDate || start),
    source: String(body.source || "end_of_day_profit_summary"),
    profitSales: Number(body.profitSales) || 0,
    partsOther: Number(body.partsOther) || 0,
    sublet: Number(body.sublet) || 0,
    partsCost: Number(body.partsCost) || 0,
    feesCost: Number(body.feesCost) || 0,
    capturedAt,
    categories: body.categories,
  });
  await audit(db, readerActor(), "shop_financials", weekStart, "manager", { source: body.source, profitSales: body.profitSales, sublet: body.sublet });
  return Response.json({ ok: true, weekStart }, { status: 201 });
}
