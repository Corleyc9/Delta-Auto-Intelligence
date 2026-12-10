import { r2Bucket } from "../lib/r2.ts";
import type { PayrollActor } from "./access.ts";
import { notifyCfo } from "./webhook.ts";
import { audit, readRequest, requestFiles, type RequestRow, type Sql } from "./store.ts";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"]);

export function presentRequest(row: RequestRow, files: Array<{ id: string; filename: string; content_type: string; size: number }>, origin: string) {
  return {
    id: row.id,
    submitter: row.submitter,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    type: row.type,
    driverId: row.driver_id,
    employeeId: row.employee_id,
    week: row.week_start,
    text: row.text,
    status: row.status,
    resolutionNote: row.resolution_note,
    links: JSON.parse(row.links_json || "[]") as Array<{ label: string; href: string }>,
    notificationStatus: row.notification_status,
    notificationError: row.notification_error,
    notificationAttempts: row.notification_attempts,
    files: files.map((file) => ({
      id: file.id,
      name: file.filename,
      contentType: file.content_type,
      bytes: file.size,
      url: `${origin}/api/payroll/bot/requests/${row.id}/files/${file.id}`,
    })),
  };
}

export async function saveRequest(input: {
  db: Sql;
  env: Record<string, unknown>;
  actor: PayrollActor;
  origin: string;
  submitter: string;
  type: "tow_sheet" | "note";
  driverId: string;
  employeeId: string;
  weekStart: string;
  text: string;
  files: File[];
}) {
  if (!input.submitter.trim()) return { error: "Your name is required", status: 400 as const };
  if (input.type === "note" && input.text.trim().length < 3 && input.files.length === 0) {
    return { error: "Type the request", status: 400 as const };
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const bucket = r2Bucket(input.env);
  if (input.files.length && !bucket?.put) return { error: "File storage is not configured", status: 503 as const };
  const stored: Array<{ id: string; filename: string; content_type: string; size: number }> = [];
  for (const file of input.files) {
    const type = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
    if (!ALLOWED.has(type)) return { error: `${file.name} must be a photo or PDF`, status: 400 as const };
    if (file.size > 8_000_000) return { error: `${file.name} is over 8 MB`, status: 400 as const };
    const fileId = crypto.randomUUID();
    const key = `payroll-requests/${id}/${fileId}`;
    await bucket!.put!(key, await file.arrayBuffer(), { httpMetadata: { contentType: type } });
    await input.db.prepare(
      `INSERT INTO payroll_request_files (id, request_id, filename, content_type, size, r2_key) VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(fileId, id, file.name.slice(0, 180), type, file.size, key).run();
    stored.push({ id: fileId, filename: file.name, content_type: type, size: file.size });
  }
  await input.db.prepare(
    `INSERT INTO payroll_requests (id, submitter, created_at, updated_at, type, driver_id, employee_id, week_start, text, status, resolution_note, links_json, notification_status, notification_error, notification_attempts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', '', '[]', 'pending', '', 0)`,
  ).bind(id, input.submitter.trim().slice(0, 80), now, now, input.type, input.driverId, input.employeeId, input.weekStart, input.text.slice(0, 4000)).run();
  await audit(input.db, input.actor, "payroll_request", input.weekStart, input.employeeId || input.driverId, { id, type: input.type, submitter: input.submitter });
  const row = await readRequest(input.db, id);
  if (!row) return { error: "Could not save the request", status: 500 as const };
  const payload = presentRequest(row, stored, input.origin);
  const notice = await deliver(input.db, input.env, row.id, payload);
  const saved = await readRequest(input.db, id);
  return { request: presentRequest(saved ?? row, stored, input.origin), notice };
}

async function deliver(db: Sql, env: Record<string, unknown>, id: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const result = await notifyCfo(String(env.PAYROLL_CFO_WEBHOOK_URL || ""), String(env.PAYROLL_CFO_WEBHOOK_SECRET || ""), body);
  await db.prepare(
    `UPDATE payroll_requests SET notification_status = ?, notification_error = ?, notification_attempts = ?, updated_at = ? WHERE id = ?`,
  ).bind(result.status, result.error, result.attempts, new Date().toISOString(), id).run();
  return result;
}

export async function retryNotice(db: Sql, env: Record<string, unknown>, id: string, origin: string) {
  const row = await readRequest(db, id);
  if (!row) return null;
  const files = await requestFiles(db, id);
  const payload = presentRequest(row, files, origin);
  await deliver(db, env, id, payload);
  const saved = await readRequest(db, id);
  return presentRequest(saved ?? row, files, origin);
}
