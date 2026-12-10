import { guardUi } from "@/app/payroll/guard";
import { retryNotice } from "@/app/payroll/inbox";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const { id } = await context.params;
  const requestRow = await retryNotice(guard.db, guard.env, id, new URL(request.url).origin);
  if (!requestRow) return Response.json({ error: "Request not found" }, { status: 404 });
  return Response.json(requestRow);
}
