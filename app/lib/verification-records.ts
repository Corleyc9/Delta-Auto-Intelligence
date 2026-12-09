import type { VerificationRecord } from "./types.ts";

/** Same list the dashboard Verify screen loads. Pending rows first, then newest diagnosed. */
export const VERIFICATION_LIST_SQL = `SELECT * FROM ro_verification_cycles
    ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, diagnosed_at DESC LIMIT 1000`;

export function verificationRecord(row: Record<string, unknown>): VerificationRecord {
  return {
    id: Number(row.id), roNumber: String(row.ro_number), customer: String(row.customer),
    vehicle: String(row.vehicle), serviceWriter: String(row.service_writer),
    detailUrl: String(row.detail_url || ""), amount: Number(row.amount) || 0,
    section: String(row.section), diagnosedAt: String(row.diagnosed_at),
    firstSeenAt: row.first_seen_at ? String(row.first_seen_at) : null,
    verifyLabelSeenAt: row.verify_label_seen_at ? String(row.verify_label_seen_at) : null,
    status: String(row.status) as VerificationRecord["status"],
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
    verificationNote: String(row.verification_note || ""), lastSeenAt: String(row.last_seen_at),
    tekmetricLabelStatus: String(row.tekmetric_label_status || "") as VerificationRecord["tekmetricLabelStatus"],
    tekmetricLabelTarget: String(row.tekmetric_label_target || ""),
    tekmetricLabelError: String(row.tekmetric_label_error || ""),
    tekmetricLabelUpdatedAt: row.tekmetric_label_updated_at ? String(row.tekmetric_label_updated_at) : null,
    currentLabel: String(row.current_label || ""),
    currentLabelReadAt: row.current_label_read_at ? String(row.current_label_read_at) : null,
    currentLabelSource: String(row.current_label_source || ""),
    estimateGpPerHour: row.estimate_gp_per_hour == null || row.estimate_gp_per_hour === ""
      ? null
      : Number(row.estimate_gp_per_hour),
  };
}

type QueryRows = {
  prepare(sql: string): {
    all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  };
};

export async function loadVerificationRecords(db: QueryRows): Promise<VerificationRecord[]> {
  const rows = await db.prepare(VERIFICATION_LIST_SQL).all<Record<string, unknown>>();
  return (rows.results ?? []).map(verificationRecord);
}
