import { centralCalendarDay } from "./calendar.ts";
import { gpPerHourBand } from "./goals.ts";
import {
  confirmedCurrentLabel,
  cycleSeenAt,
  gradedGpPerHour,
  isBeforeVerifyCutoff,
  isIncomingVerifyLabel,
  isLowGpPerHour,
  knownGpPerHour,
  lowGpPhrase,
  normalizeRoNumber,
  boardLabelMap,
} from "./verify-queue.ts";

/**
 * One-time, idempotent clear of the Verify backlog.
 *
 * Closes a pending cycle only when the RO's current Tekmetric label is confirmed
 * and that label is not an incoming Verify label. Confirmation is the latest
 * Job Board snapshot (the RO is on the board right now) or a repair-order page
 * read / label webhook stored on the cycle. A missing label is a skip, not a clear.
 *
 * History stays: status becomes "cleared", the row is not deleted, and the note
 * is "auto-cleared YYYY-MM-DD: no Verify label in Tekmetric".
 * Known low GP/hr is appended and returned so those ROs can be flagged.
 * This does not approve, authorize, send, or pay anything in Tekmetric.
 */

export type CleanupDb = {
  prepare(sql: string): {
    bind(...params: unknown[]): {
      run(): Promise<{ meta?: { changes?: number } }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  };
};

export type PendingCleanupRow = {
  id: number;
  roNumber: string;
  customer: string;
  vehicle: string;
  serviceWriter: string;
  amount: number;
  currentLabel: string;
  currentLabelSource: string;
  currentLabelReadAt: string | null;
  estimateGpPerHour: number | null;
  queueOrigin: string;
  diagnosedAt: string;
  firstSeenAt: string;
};

export type LowGpClear = {
  id: number;
  roNumber: string;
  customer: string;
  vehicle: string;
  serviceWriter: string;
  gpPerHour: number;
  gradeNote: string;
};

export type ClearPlanItem = PendingCleanupRow & {
  gpPerHour: number | null;
  low: boolean;
  note: string;
};

export function centralDay(now = new Date()): string {
  return centralCalendarDay(now);
}

/** History note for the 2026-12-09 Verify reset. The wording stays fixed. */
export const VERIFY_RESET_NOTE = "reset 2026-12-09: older than 3 days, no Verify label";

/** The reset compares this column. No Tekmetric created date is stored. */
export const VERIFY_RESET_DATE_FIELD = "diagnosed_at" as const;

export const VERIFY_RESET_DATE_DETAIL =
  "No repair-order created date is stored. diagnosed_at is when this cycle first entered Verify (enteredQueueAt). When first_seen_at is stored and earlier, that time is used.";

export function autoClearNote(day: string): string {
  return `auto-cleared ${day}: no Verify label in Tekmetric`;
}

export function planVerifyCleanup(input: {
  pending: PendingCleanupRow[];
  boardLabels: ReadonlyMap<string, string>;
  audits: Array<{ roNumber?: string | number | null; grossProfitPerHour?: number | null }>;
  day: string;
}): { clear: ClearPlanItem[]; skip: PendingCleanupRow[]; keep: PendingCleanupRow[] } {
  const clear: ClearPlanItem[] = [];
  const skip: PendingCleanupRow[] = [];
  const keep: PendingCleanupRow[] = [];
  for (const row of input.pending) {
    const gp = gradedGpPerHour(row.roNumber, input.audits, row.estimateGpPerHour);
    // Rows opened under the new rule stay when GP/hr is still low.
    // Only the older backlog (no queue_origin) is cleared for low GP, and those are flagged.
    if (row.queueOrigin && isLowGpPerHour(gp)) {
      keep.push(row);
      continue;
    }
    const label = confirmedCurrentLabel(row, input.boardLabels);
    if (!label.confirmed) {
      skip.push(row);
      continue;
    }
    if (isIncomingVerifyLabel(label.label)) {
      keep.push(row);
      continue;
    }
    const low = isLowGpPerHour(gp);
    const note = low && gp != null
      ? `${autoClearNote(input.day)}; ${lowGpPhrase(gp)}`
      : autoClearNote(input.day);
    clear.push({ ...row, gpPerHour: gp, low, note });
  }
  return { clear, skip, keep };
}

const PENDING_SQL = `SELECT id, ro_number, customer, vehicle, service_writer, amount,
  current_label, current_label_source, current_label_read_at, estimate_gp_per_hour, queue_origin,
  diagnosed_at, first_seen_at
  FROM ro_verification_cycles WHERE status = 'pending' ORDER BY diagnosed_at ASC, id ASC`;

const POLICY_READ_SQL = `SELECT not_graded_before FROM verify_queue_policy WHERE id = 1`;

const POLICY_WRITE_SQL = `INSERT INTO verify_queue_policy (id, not_graded_before, updated_at) VALUES (1, ?, ?)
  ON CONFLICT(id) DO UPDATE SET not_graded_before = excluded.not_graded_before, updated_at = excluded.updated_at`;

const BOARD_SQL = `SELECT repair_orders_json FROM job_board_snapshots
  WHERE repair_orders_json <> '[]'
  ORDER BY captured_at DESC, id DESC LIMIT 1`;

const AUDIT_SQL = `SELECT audits_json FROM ticket_audit_snapshots
  ORDER BY captured_at DESC, id DESC LIMIT 1`;

const FLAGGED_SQL = `SELECT id, ro_number, customer, vehicle, service_writer, estimate_gp_per_hour, verification_note
  FROM ro_verification_cycles
  WHERE status = 'cleared' AND verification_note LIKE 'auto-cleared %low GP/hr%'
  ORDER BY id ASC`;

function pendingRow(row: Record<string, unknown>): PendingCleanupRow {
  const stored = row.estimate_gp_per_hour;
  const gp = stored == null || stored === "" ? null : Number(stored);
  return {
    id: Number(row.id),
    roNumber: String(row.ro_number || ""),
    customer: String(row.customer || ""),
    vehicle: String(row.vehicle || ""),
    serviceWriter: String(row.service_writer || ""),
    amount: Number(row.amount) || 0,
    currentLabel: String(row.current_label || ""),
    currentLabelSource: String(row.current_label_source || ""),
    currentLabelReadAt: row.current_label_read_at ? String(row.current_label_read_at) : null,
    estimateGpPerHour: knownGpPerHour(Number.isFinite(gp) ? gp : null),
    queueOrigin: String(row.queue_origin || ""),
    diagnosedAt: String(row.diagnosed_at || ""),
    firstSeenAt: String(row.first_seen_at || ""),
  };
}

export function parseBoardLabels(raw: unknown): Map<string, string> {
  if (raw == null) return new Map();
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return new Map();
    return boardLabelMap(parsed as Array<{ roNumber?: string; label?: string }>);
  } catch {
    return new Map();
  }
}

export function parseAuditGp(raw: unknown): Array<{ roNumber: string; grossProfitPerHour: number | null }> {
  if (raw == null) return [];
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const row = item as { roNumber?: string | number; grossProfitPerHour?: number | null };
      return { roNumber: String(row.roNumber ?? ""), grossProfitPerHour: row.grossProfitPerHour ?? null };
    });
  } catch {
    return [];
  }
}

function lowGpClear(item: { id: number; roNumber: string; customer: string; vehicle: string; serviceWriter: string; gpPerHour: number | null }): LowGpClear | null {
  if (item.gpPerHour == null || !isLowGpPerHour(item.gpPerHour)) return null;
  return {
    id: item.id,
    roNumber: item.roNumber,
    customer: item.customer,
    vehicle: item.vehicle,
    serviceWriter: item.serviceWriter,
    gpPerHour: item.gpPerHour,
    gradeNote: lowGpPhrase(item.gpPerHour),
  };
}

function flaggedFromNote(row: Record<string, unknown>): LowGpClear | null {
  const note = String(row.verification_note || "");
  const match = note.match(/low GP\/hr \$([0-9]+(?:\.[0-9]+)?)/);
  const fromNote = match ? Number(match[1]) : null;
  const stored = row.estimate_gp_per_hour == null ? null : Number(row.estimate_gp_per_hour);
  const gp = knownGpPerHour(fromNote) ?? knownGpPerHour(stored);
  if (gp == null || gpPerHourBand(gp) !== "low") return null;
  return {
    id: Number(row.id),
    roNumber: String(row.ro_number || ""),
    customer: String(row.customer || ""),
    vehicle: String(row.vehicle || ""),
    serviceWriter: String(row.service_writer || ""),
    gpPerHour: gp,
    gradeNote: lowGpPhrase(gp),
  };
}

export type VerifyCleanupReport = {
  ok: true;
  day: string;
  cleared: number;
  skipped: number;
  kept: number;
  lowGpCleared: LowGpClear[];
  lowGpFlagged: LowGpClear[];
};

/** Close confirmed non-Verify pending cycles. Safe to run again: pending rows only. */
export async function runVerifyCleanup(db: CleanupDb, now = new Date()): Promise<VerifyCleanupReport> {
  const day = centralDay(now);
  const nowIso = now.toISOString();
  const [pendingResult, boardRow, auditRow] = await Promise.all([
    db.prepare(PENDING_SQL).all<Record<string, unknown>>(),
    db.prepare(BOARD_SQL).first<{ repair_orders_json?: string }>(),
    db.prepare(AUDIT_SQL).first<{ audits_json?: string }>(),
  ]);
  const pending = (pendingResult.results ?? []).map(pendingRow);
  const plan = planVerifyCleanup({
    pending,
    boardLabels: parseBoardLabels(boardRow?.repair_orders_json),
    audits: parseAuditGp(auditRow?.audits_json),
    day,
  });
  let cleared = 0;
  for (const item of plan.clear) {
    const result = await db.prepare(`UPDATE ro_verification_cycles SET
      status = 'cleared', verified_at = ?, verified_by = 'auto-clear', verification_note = ?,
      estimate_gp_per_hour = CASE WHEN ? IS NULL THEN estimate_gp_per_hour ELSE ? END
      WHERE id = ? AND status = 'pending'`)
      .bind(nowIso, item.note, item.gpPerHour, item.gpPerHour, item.id)
      .run();
    cleared += Number(result.meta?.changes || 0);
  }
  const lowGpCleared = plan.clear.flatMap((item) => {
    const flagged = lowGpClear(item);
    return flagged ? [flagged] : [];
  });
  if (lowGpCleared.length) {
    console.info(`verify cleanup low-gp ${lowGpCleared.map((item) => `${item.roNumber} ${item.gradeNote}`).join(", ")}`);
  }
  const flaggedRows = await db.prepare(FLAGGED_SQL).all<Record<string, unknown>>();
  const lowGpFlagged = (flaggedRows.results ?? []).flatMap((row) => {
    const flagged = flaggedFromNote(row);
    return flagged ? [flagged] : [];
  });
  return {
    ok: true,
    day,
    cleared,
    skipped: plan.skip.length,
    kept: plan.keep.length,
    lowGpCleared,
    lowGpFlagged,
  };
}

export function keepCreatedSinceDay(value: unknown): string | null {
  const day = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/** Empty until the reset runs. A bad or missing table reads as no cutoff. */
export async function readNotGradedBefore(db: CleanupDb): Promise<string | null> {
  try {
    const row = await db.prepare(POLICY_READ_SQL).first<{ not_graded_before?: string }>();
    return keepCreatedSinceDay(row?.not_graded_before);
  } catch {
    return null;
  }
}

export async function storeNotGradedBefore(db: CleanupDb, day: string, nowIso: string): Promise<void> {
  await db.prepare(POLICY_WRITE_SQL).bind(day, nowIso).run();
}

export function planVerifyReset(input: {
  pending: PendingCleanupRow[];
  boardLabels: ReadonlyMap<string, string>;
  audits: Array<{ roNumber?: string | number | null; grossProfitPerHour?: number | null }>;
  keepCreatedSince: string;
}): { clear: ClearPlanItem[]; keepRecent: PendingCleanupRow[]; keepVerifyLabel: PendingCleanupRow[] } {
  const clear: ClearPlanItem[] = [];
  const keepRecent: PendingCleanupRow[] = [];
  const keepVerifyLabel: PendingCleanupRow[] = [];
  for (const row of input.pending) {
    const gp = gradedGpPerHour(row.roNumber, input.audits, row.estimateGpPerHour);
    if (!isBeforeVerifyCutoff(cycleSeenAt(row), input.keepCreatedSince)) {
      keepRecent.push(row);
      continue;
    }
    const label = confirmedCurrentLabel(row, input.boardLabels);
    if (label.confirmed && isIncomingVerifyLabel(label.label)) {
      keepVerifyLabel.push(row);
      continue;
    }
    clear.push({
      ...row,
      gpPerHour: gp,
      low: isLowGpPerHour(gp),
      note: VERIFY_RESET_NOTE,
    });
  }
  return { clear, keepRecent, keepVerifyLabel };
}

export type VerifyResetReport = {
  ok: true;
  mode: "reset";
  day: string;
  keepCreatedSince: string;
  dateField: typeof VERIFY_RESET_DATE_FIELD;
  dateFieldDetail: string;
  cleared: number;
  kept: number;
  keptByReason: { recent: number; verifyLabel: number };
  lowGpCleared: LowGpClear[];
};

/**
 * One-time clear of pending Verify cycles first seen before keepCreatedSince,
 * unless Tekmetric currently confirms an incoming Verify label.
 * Safe to run again: only pending rows are closed, and the cutoff stays stored
 * so an older not-graded cycle does not rejoin the queue.
 * Does not approve, authorize, send, or pay.
 */
export async function runVerifyReset(db: CleanupDb, keepCreatedSince: string, now = new Date()): Promise<VerifyResetReport> {
  const day = centralDay(now);
  const nowIso = now.toISOString();
  await storeNotGradedBefore(db, keepCreatedSince, nowIso);
  const [pendingResult, boardRow, auditRow] = await Promise.all([
    db.prepare(PENDING_SQL).all<Record<string, unknown>>(),
    db.prepare(BOARD_SQL).first<{ repair_orders_json?: string }>(),
    db.prepare(AUDIT_SQL).first<{ audits_json?: string }>(),
  ]);
  const pending = (pendingResult.results ?? []).map(pendingRow);
  const plan = planVerifyReset({
    pending,
    boardLabels: parseBoardLabels(boardRow?.repair_orders_json),
    audits: parseAuditGp(auditRow?.audits_json),
    keepCreatedSince,
  });
  let cleared = 0;
  const lowGpCleared: LowGpClear[] = [];
  for (const item of plan.clear) {
    const result = await db.prepare(`UPDATE ro_verification_cycles SET
      status = 'cleared', verified_at = ?, verified_by = 'reset', verification_note = ?,
      estimate_gp_per_hour = CASE WHEN ? IS NULL THEN estimate_gp_per_hour ELSE ? END
      WHERE id = ? AND status = 'pending'`)
      .bind(nowIso, VERIFY_RESET_NOTE, item.gpPerHour, item.gpPerHour, item.id)
      .run();
    const changes = Number(result.meta?.changes || 0);
    if (!changes) continue;
    cleared += changes;
    const flagged = lowGpClear(item);
    if (flagged) lowGpCleared.push(flagged);
  }
  if (lowGpCleared.length) {
    console.info(`verify reset low-gp ${lowGpCleared.map((item) => `${item.roNumber} ${item.gradeNote}`).join(", ")}`);
  }
  const keptByReason = {
    recent: plan.keepRecent.length,
    verifyLabel: plan.keepVerifyLabel.length,
  };
  return {
    ok: true,
    mode: "reset",
    day,
    keepCreatedSince,
    dateField: VERIFY_RESET_DATE_FIELD,
    dateFieldDetail: VERIFY_RESET_DATE_DETAIL,
    cleared,
    kept: keptByReason.recent + keptByReason.verifyLabel,
    keptByReason,
    lowGpCleared,
  };
}

type AuditGrade = {
  roNumber?: string | number | null;
  customer?: string | null;
  vehicle?: string | null;
  serviceWriter?: string | null;
  detailUrl?: string | null;
  grossProfitPerHour?: number | null;
};

/**
 * Remember graded GP on pending cycles, and open a cycle for a current low-GP
 * estimate that was never queued. An auto-cleared RO is not put back; if GP
 * is learned later, the low-GP phrase is added to the note so the flag list
 * still shows it. After the reset cutoff is stored, an RO first seen before
 * that day is not opened again for low GP. A Verify label can still open one.
 */
export async function enrollLowGpEstimates(db: CleanupDb, audits: AuditGrade[], nowIso: string): Promise<number> {
  const cutoff = await readNotGradedBefore(db);
  let enrolled = 0;
  for (const audit of audits) {
    const ro = normalizeRoNumber(audit.roNumber);
    const gp = knownGpPerHour(audit.grossProfitPerHour);
    if (!ro || gp == null) continue;
    await db.prepare(`UPDATE ro_verification_cycles SET estimate_gp_per_hour = ?, estimate_gp_read_at = ?
      WHERE ro_number = ? AND status = 'pending'`)
      .bind(gp, nowIso, ro)
      .run();
    if (!isLowGpPerHour(gp)) continue;
    const pending = await db.prepare(
      `SELECT id FROM ro_verification_cycles WHERE ro_number = ? AND status = 'pending' LIMIT 1`,
    ).bind(ro).first<{ id: number }>();
    if (pending?.id) continue;
    const cleared = await db.prepare(
      `SELECT id, verification_note FROM ro_verification_cycles
       WHERE ro_number = ? AND status = 'cleared' AND verification_note LIKE 'auto-cleared %'
       ORDER BY id DESC LIMIT 1`,
    ).bind(ro).first<{ id: number; verification_note?: string }>();
    if (cleared?.id) {
      const note = String(cleared.verification_note || "");
      if (!note.includes("low GP/hr")) {
        await db.prepare(`UPDATE ro_verification_cycles SET
          estimate_gp_per_hour = ?, estimate_gp_read_at = ?, verification_note = ?
          WHERE id = ?`)
          .bind(gp, nowIso, `${note}; ${lowGpPhrase(gp)}`, cleared.id)
          .run();
      }
      continue;
    }
    if (cutoff) {
      const prior = await db.prepare(
        `SELECT MIN(COALESCE(NULLIF(first_seen_at, ''), diagnosed_at)) AS seen
         FROM ro_verification_cycles WHERE ro_number = ?`,
      ).bind(ro).first<{ seen?: string | null }>();
      // A blank prior means this RO has never been queued. That is a new RO.
      if (prior?.seen && isBeforeVerifyCutoff(String(prior.seen), cutoff)) continue;
    }
    await db.prepare(`INSERT INTO ro_verification_cycles
      (ro_number, customer, vehicle, service_writer, detail_url, amount, section,
       diagnosed_at, verify_label_seen_at, status, last_seen_at, estimate_gp_per_hour, estimate_gp_read_at, queue_origin, first_seen_at)
      VALUES (?, ?, ?, ?, ?, 0, 'estimates', ?, NULL, 'pending', ?, ?, ?, 'low-gp',
        COALESCE((SELECT MIN(COALESCE(NULLIF(first_seen_at, ''), diagnosed_at)) FROM ro_verification_cycles WHERE ro_number = ?), ?))`)
      .bind(
        ro,
        String(audit.customer || "Unknown").slice(0, 200),
        String(audit.vehicle || "").slice(0, 200),
        String(audit.serviceWriter || "Unassigned").slice(0, 120),
        String(audit.detailUrl || "").slice(0, 1000),
        nowIso,
        nowIso,
        gp,
        nowIso,
        ro,
        nowIso,
      )
      .run();
    enrolled += 1;
  }
  return enrolled;
}

export type LabelRead = {
  roNumber?: string;
  label?: string;
  labelRead?: boolean;
  gpPerHour?: number | null;
  gpRead?: boolean;
};

/** Store a direct repair-order read. A failed label read does not confirm anything. */
export async function storeVerifyLabelReads(db: CleanupDb, reads: LabelRead[], nowIso: string): Promise<number> {
  let stored = 0;
  for (const read of reads) {
    const ro = normalizeRoNumber(read.roNumber);
    if (!ro || !read.labelRead) continue;
    const label = String(read.label || "").trim().slice(0, 80);
    if (!label) continue;
    const gp = read.gpRead ? knownGpPerHour(read.gpPerHour) : null;
    const result = await db.prepare(`UPDATE ro_verification_cycles SET
      current_label = ?, current_label_read_at = ?, current_label_source = 'ro-page',
      estimate_gp_per_hour = CASE WHEN ? = 1 THEN ? ELSE estimate_gp_per_hour END,
      estimate_gp_read_at = CASE WHEN ? = 1 THEN ? ELSE estimate_gp_read_at END
      WHERE ro_number = ? AND status = 'pending'`)
      .bind(label, nowIso, gp == null ? 0 : 1, gp, gp == null ? 0 : 1, nowIso, ro)
      .run();
    stored += Number(result.meta?.changes || 0);
  }
  return stored;
}
