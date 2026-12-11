import { botFailure, guardBot } from "@/app/payroll/guard";
import { presentRequest } from "@/app/payroll/inbox";
import { audit, readRequest, requestFiles } from "@/app/payroll/store";
import type { RequestStatus } from "@/app/payroll/types";

const STATUSES = new Set<RequestStatus>(["new", "in_progress", "done", "needs_review"]);

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const { id } = await context.params;
  const row = await readRequest(guard.db, id);
  if (!row) return Response.json({ error: "Request not found" }, { status: 404 });
  return Response.json(presentRequest(row, await requestFiles(guard.db, id), new URL(request.url).origin));
  } catch (error) {
    return botFailure(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
  const guard = await guardBot(request);
  if ("error" in guard) return guard.error;
  const { id } = await context.params;
  const row = await readRequest(guard.db, id);
  if (!row) return Response.json({ error: "Request not found" }, { status: 404 });
  const body = await request.json() as { status?: string; resolutionNote?: string; links?: Array<{ label?: string; href?: string }> };
  const status = String(body.status || row.status) as RequestStatus;
  if (!STATUSES.has(status)) return Response.json({ error: "Status must be new, in_progress, done, or needs_review" }, { status: 400 });
  const links = Array.isArray(body.links) ? body.links.map((link) => ({ label: String(link.label || ""), href: String(link.href || "") })).slice(0, 20) : JSON.parse(row.links_json || "[]");
  const note = body.resolutionNote == null ? row.resolution_note : String(body.resolutionNote).slice(0, 2000);
  const now = new Date().toISOString();
  await guard.db.prepare(
    `UPDATE payroll_requests SET status = ?, resolution_note = ?, links_json = ?, updated_at = ? WHERE id = ?`,
  ).bind(status, note, JSON.stringify(links), now, id).run();
  await audit(guard.db, guard.actor, "request_status", row.week_start, row.employee_id || row.driver_id, { id, status, note });
  const saved = await readRequest(guard.db, id);
  return Response.json(presentRequest(saved!, await requestFiles(guard.db, id), new URL(request.url).origin));
  } catch (error) {
    return botFailure(error);
  }
}
