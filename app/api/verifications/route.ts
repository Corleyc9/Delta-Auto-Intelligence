import { requireApiUser } from "@/app/chatgpt-auth";
import { enqueueTekmetricVerifyLabelJob, resolveTekmetricVerifyLabel } from "@/app/lib/tekmetric-verify-label";
import { loadVerificationRecords, verificationRecord } from "@/app/lib/verification-records";
import { readNotGradedBefore } from "@/app/lib/verify-cleanup";
import { ensureSchema } from "@/db/ensure-schema";
import { runtimeEnv } from "@/app/lib/runtime";

export async function GET() {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  const [records, notGradedBefore] = await Promise.all([
    loadVerificationRecords(env.DB),
    readNotGradedBefore(env.DB),
  ]);
  return Response.json({ records, notGradedBefore });
}

export async function PATCH(request: Request) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const body = await request.json() as { id?: number; note?: string };
  const id = Math.floor(Number(body.id));
  if (!id || id < 1) return Response.json({ error: "Invalid verification record." }, { status: 400 });
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  const verifiedAt = new Date().toISOString();
  const verifiedBy = auth.displayName || auth.email || "Dashboard user";
  const note = String(body.note || "").trim().slice(0, 600);
  const result = await env.DB.prepare(`UPDATE ro_verification_cycles SET
    status = 'verified', verified_at = ?, verified_by = ?, verification_note = ?
    WHERE id = ? AND status = 'pending'`)
    .bind(verifiedAt, verifiedBy, note, id).run();
  if (!result.meta.changes) return Response.json({ error: "This RO was already verified or could not be found." }, { status: 409 });
  const row = await env.DB.prepare("SELECT * FROM ro_verification_cycles WHERE id = ?")
    .bind(id).first<Record<string, unknown>>();
  if (row) {
    try {
      await enqueueTekmetricVerifyLabelJob(env.DB, {
        verificationId: id,
        roNumber: String(row.ro_number || ""),
        detailUrl: String(row.detail_url || ""),
        targetLabel: resolveTekmetricVerifyLabel(env),
        nowIso: verifiedAt,
      });
    } catch {
      // Dashboard Verify still succeeds if the shop reader is offline or
      // the label job cannot be stored. Status stays empty until a later retry.
    }
  }
  const refreshed = await env.DB.prepare("SELECT * FROM ro_verification_cycles WHERE id = ?")
    .bind(id).first<Record<string, unknown>>();
  return Response.json({ ok: true, record: refreshed ? verificationRecord(refreshed) : (row ? verificationRecord(row) : null) });
}
