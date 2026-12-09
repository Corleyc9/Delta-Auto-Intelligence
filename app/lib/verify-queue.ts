import { centralCalendarDayOf } from "./calendar.ts";
import { GP_PER_HOUR_MINIMUM } from "./goals.ts";

/**
 * Verify queue membership (v1.6.50).
 *
 * An RO is waiting in Verify when either:
 * - Tekmetric's current custom label is an incoming Verify label, or
 * - its estimate GP per labor hour is known and under the shared minimum
 *   in reader/shop_targets.json.
 *
 * A missing rate is not low. A cycle whose label is not confirmed stays
 * visible as not graded, except cycles first seen before the stored reset
 * cutoff. That cutoff is written by POST /api/verifications/cleanup
 * {"mode":"reset"}. Those older cycles stay out unless the current label
 * is a confirmed incoming Verify label. Cycles first seen on or after the
 * cutoff follow the normal rule.
 *
 * GP matching: the hourly ticket audit only opens estimates and WIP that are
 * on the Job Board right now. Older pending cycles are absent from that
 * snapshot (not a number-format miss). Lookup still compares digits only, so
 * "RO#38775" and "38775" hit the same audit when the RO is actually in it.
 * A direct repair-order read stores estimate_gp_per_hour for ROs the audit
 * does not cover. Zero and a missing field both mean not graded.
 */

export type VerifyQueueReason = "label" | "lowGp" | "both" | "notGraded";

/** Incoming tags that mean the RO still needs review. Not "Verified/Send Estimate". */
export function isIncomingVerifyLabel(label: string): boolean {
  const value = String(label || "").toLowerCase();
  return value === "verify"
    || value.includes("verify parts&labor")
    || value.includes("verify parts/labor")
    || value.includes("verify parts and labor");
}

export function normalizeRoNumber(value: string | number | null | undefined): string {
  return String(value ?? "").replace(/\D/g, "");
}

const RO_DETAIL_PATH = /\/admin\/shop\/4326\/repair-orders\/\d+/i;

/** True only for a real repair-order deep link. Does not invent one from an RO number. */
export function isRepairOrderDetailUrl(url: string): boolean {
  const value = String(url || "").trim();
  if (!value) return false;
  try {
    return RO_DETAIL_PATH.test(new URL(value).pathname);
  } catch {
    return RO_DETAIL_PATH.test(value);
  }
}

/** A stored 0 is "not read", same as the shared band. Null means not graded. */
export function knownGpPerHour(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value === 0) return null;
  return value;
}

export function isLowGpPerHour(value: number | null | undefined): boolean {
  const gp = knownGpPerHour(value);
  return gp != null && gp < GP_PER_HOUR_MINIMUM;
}

export function lowGpPhrase(value: number): string {
  return `low GP/hr $${value.toFixed(2)}`;
}

/** Pending cycles only, in the order the caller already sorted them. */
export function pendingVerificationRecords<T extends { status: string }>(records: T[]): T[] {
  return records.filter((item) => item.status === "pending");
}

/**
 * GP/hr the Verify screen shows for an RO.
 * Digits-only match. The first hit wins. Missing or 0 becomes 0 so the shared band says not read.
 */
export function verifyQueueGpPerHour(
  roNumber: string,
  audits: Array<{ roNumber?: string | number | null; grossProfitPerHour?: number | null }>,
): number {
  const key = normalizeRoNumber(roNumber);
  if (!key) return 0;
  const hit = audits.find((audit) => normalizeRoNumber(audit.roNumber) === key);
  const gp = hit?.grossProfitPerHour;
  return typeof gp === "number" && Number.isFinite(gp) ? gp : 0;
}

/**
 * Graded estimate GP/hr.
 * An RO that is in the latest ticket audit uses that row (0 stays not graded).
 * An RO the audit did not open uses a direct read stored on the cycle.
 */
export function gradedGpPerHour(
  roNumber: string,
  audits: Array<{ roNumber?: string | number | null; grossProfitPerHour?: number | null }>,
  stored: number | null | undefined,
): number | null {
  const key = normalizeRoNumber(roNumber);
  if (!key) return knownGpPerHour(stored);
  const hit = audits.find((audit) => normalizeRoNumber(audit.roNumber) === key);
  if (hit) return knownGpPerHour(hit.grossProfitPerHour);
  return knownGpPerHour(stored);
}

export type LabelConfirmation = { confirmed: true; label: string } | { confirmed: false; label: "" };

/**
 * Current Tekmetric label.
 * The latest Job Board snapshot confirms ROs that are on it right now.
 * A repair-order page read or a label webhook confirms an RO that has left that board.
 * ro_diagnosis_watch.last_label is not a confirmation: it keeps the last chip seen
 * on the WIP board and does not cover the older queue.
 */
export function confirmedCurrentLabel(
  row: { roNumber: string; currentLabel?: string | null; currentLabelSource?: string | null; currentLabelReadAt?: string | null },
  boardLabels: ReadonlyMap<string, string>,
): LabelConfirmation {
  const key = normalizeRoNumber(row.roNumber);
  if (key && boardLabels.has(key)) return { confirmed: true, label: boardLabels.get(key) || "" };
  const source = String(row.currentLabelSource || "");
  const label = String(row.currentLabel || "").trim();
  const readAt = String(row.currentLabelReadAt || "").trim();
  if ((source === "ro-page" || source === "webhook") && label && readAt) {
    return { confirmed: true, label };
  }
  return { confirmed: false, label: "" };
}

/**
 * True when this cycle was first seen before the stored reset cutoff.
 * No cutoff means the gate is off. A blank timestamp counts as before the
 * cutoff once one is stored, so an undated backlog row does not stay waiting.
 */
export function isBeforeVerifyCutoff(seenAt: string | null | undefined, cutoff: string | null | undefined): boolean {
  if (!cutoff || !/^\d{4}-\d{2}-\d{2}$/.test(cutoff)) return false;
  const day = centralCalendarDayOf(String(seenAt || ""));
  if (!day) return true;
  return day < cutoff;
}

/**
 * When the cycle was first seen. diagnosed_at is enteredQueueAt.
 * first_seen_at is that same moment copied onto a later cycle for the RO.
 * The earlier of the two wins. There is no Tekmetric created-date column.
 */
export function cycleSeenAt(row: { diagnosedAt?: string | null; firstSeenAt?: string | null }): string {
  const first = String(row.firstSeenAt || "").trim();
  const entered = String(row.diagnosedAt || "").trim();
  if (first && entered) return first < entered ? first : entered;
  return first || entered;
}

export function verifyQueueMembership(input: {
  status: string;
  labelConfirmed: boolean;
  label: string;
  gpPerHour: number | null;
}): { include: boolean; reason: VerifyQueueReason | null } {
  if (input.status !== "pending") return { include: false, reason: null };
  const labeled = input.labelConfirmed && isIncomingVerifyLabel(input.label);
  const low = isLowGpPerHour(input.gpPerHour);
  if (labeled && low) return { include: true, reason: "both" };
  if (labeled) return { include: true, reason: "label" };
  if (low) return { include: true, reason: "lowGp" };
  if (!input.labelConfirmed) return { include: true, reason: "notGraded" };
  return { include: false, reason: null };
}

export function gradeNoteFor(reason: VerifyQueueReason, gpPerHour: number | null): string | null {
  if (gpPerHour == null) return "not graded";
  if (reason === "lowGp" || reason === "both") return lowGpPhrase(gpPerHour);
  return null;
}

export function parseBoardOrders(raw: unknown): Array<{ roNumber: string; label: string }> {
  if (raw == null) return [];
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const row = item as { roNumber?: string | number | null; label?: string | null };
      return { roNumber: String(row.roNumber ?? ""), label: String(row.label ?? "") };
    });
  } catch {
    return [];
  }
}

export function boardLabelMap(
  orders: Array<{ roNumber?: string | number | null; label?: string | null }>,
): Map<string, string> {
  const board = new Map<string, string>();
  for (const order of orders) {
    const key = normalizeRoNumber(order.roNumber);
    if (key) board.set(key, String(order.label || ""));
  }
  return board;
}

type QueueRecord = {
  status: string;
  roNumber: string;
  currentLabel?: string | null;
  currentLabelSource?: string | null;
  currentLabelReadAt?: string | null;
  estimateGpPerHour?: number | null;
  diagnosedAt?: string | null;
  firstSeenAt?: string | null;
};

export type VerifyQueueEntry<T> = T & {
  queueReason: VerifyQueueReason;
  gradedGpPerHour: number | null;
  labelConfirmed: boolean;
};

export function selectVerifyQueue<T extends QueueRecord>(
  records: T[],
  audits: Array<{ roNumber?: string | number | null; grossProfitPerHour?: number | null }>,
  boardOrders: Array<{ roNumber?: string | number | null; label?: string | null }>,
  notGradedBefore?: string | null,
): Array<VerifyQueueEntry<T>> {
  const board = boardLabelMap(boardOrders);
  const queue: Array<VerifyQueueEntry<T>> = [];
  for (const record of pendingVerificationRecords(records)) {
    const label = confirmedCurrentLabel(record, board);
    const gp = gradedGpPerHour(record.roNumber, audits, record.estimateGpPerHour);
    const membership = verifyQueueMembership({
      status: record.status,
      labelConfirmed: label.confirmed,
      label: label.label,
      gpPerHour: gp,
    });
    if (!membership.include || !membership.reason) continue;
    // Old ungraded and old low-GP cycles stay out after the reset.
    // A confirmed Verify label still belongs, and a cycle first seen on or
    // after the cutoff follows the normal rule.
    if (
      (membership.reason === "notGraded" || membership.reason === "lowGp")
      && isBeforeVerifyCutoff(cycleSeenAt(record), notGradedBefore)
    ) {
      continue;
    }
    queue.push({
      ...record,
      queueReason: membership.reason,
      gradedGpPerHour: gp,
      labelConfirmed: label.confirmed,
    });
  }
  return queue;
}
