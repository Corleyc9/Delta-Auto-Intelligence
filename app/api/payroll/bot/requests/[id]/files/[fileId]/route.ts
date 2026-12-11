import { requirePayroll } from "@/app/payroll-auth";
import { payrollBotAuth } from "@/app/payroll/access";
import { botFailure, openDb } from "@/app/payroll/guard";
import { readLocalAuth } from "@/app/payroll/store";
import { r2Bucket } from "@/app/lib/r2";

export async function GET(request: Request, context: { params: Promise<{ id: string; fileId: string }> }) {
  try {
  const { env, db } = await openDb();
  if (request.headers.get("authorization")) {
    const denied = await payrollBotAuth(request.headers.get("authorization"), env.PAYROLL_BOT_KEY, (await readLocalAuth(db)).botKeyHash);
    if (denied) return denied;
  } else {
    const denied = await requirePayroll();
    if (denied) return denied;
  }
  const { id, fileId } = await context.params;
  const file = await db.prepare(
    `SELECT filename, content_type, r2_key FROM payroll_request_files WHERE id = ? AND request_id = ?`,
  ).bind(fileId, id).first<{ filename: string; content_type: string; r2_key: string }>();
  if (!file) return Response.json({ error: "File not found" }, { status: 404 });
  const bucket = r2Bucket(env) as { get?: (key: string) => Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null> } | undefined;
  if (!bucket?.get) return Response.json({ error: "File storage is not configured" }, { status: 503 });
  const object = await bucket.get(file.r2_key);
  if (!object) return Response.json({ error: "File missing from storage" }, { status: 404 });
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType || file.content_type || "application/octet-stream",
      "Content-Disposition": `inline; filename="${file.filename.replaceAll('"', "")}"`,
      "Cache-Control": "private, no-store",
    },
  });
  } catch (error) {
    return botFailure(error);
  }
}
