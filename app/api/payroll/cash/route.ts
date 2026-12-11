import { cashCsv } from "@/app/payroll/cash";
import { cashYearReport } from "@/app/payroll/cash-report";
import { guardUi } from "@/app/payroll/guard";
import { readSettings } from "@/app/payroll/store";

export async function GET(request: Request) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const url = new URL(request.url);
  const year = Number(url.searchParams.get("year")) || new Date().getFullYear();
  const settings = await readSettings(guard.db);
  const report = await cashYearReport(guard.db, settings, year);
  if (url.searchParams.get("format") === "csv") {
    return new Response(cashCsv(report.lines), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="payroll-cash-${year}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  return Response.json(report, { headers: { "Cache-Control": "private, no-store" } });
}
