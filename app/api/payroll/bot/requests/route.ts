import { botFailure, guardBot } from "@/app/payroll/guard";
import { presentRequest } from "@/app/payroll/inbox";
import { listRequests, requestFiles } from "@/app/payroll/store";

export async function GET(request: Request) {
  try {
    const guard = await guardBot(request);
    if ("error" in guard) return guard.error;
    const status = new URL(request.url).searchParams.get("status") || "open";
    const origin = new URL(request.url).origin;
    const rows = await listRequests(guard.db, status);
    const requests = [];
    for (const row of rows) requests.push(presentRequest(row, await requestFiles(guard.db, row.id), origin));
    return Response.json({ requests });
  } catch (error) {
    return botFailure(error);
  }
}
