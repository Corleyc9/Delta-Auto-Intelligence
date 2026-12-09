/**
 * v1.6.52: the latest Job Board snapshot, without scanning every stored blob.
 *
 * `WHERE repair_orders_json <> '[]' ORDER BY captured_at` cannot use an index:
 * D1 has to read the JSON of every snapshot row. The table has no captured_at
 * index, and a new row is inserted on every reader sync (default 8 minutes)
 * and was never deleted. Readers now take the newest primary-key rows only
 * and skip an empty payload in JavaScript.
 */
export const LATEST_JOB_BOARD_LIMIT = 8;

export const LATEST_JOB_BOARD_SQL =
  `SELECT id, repair_orders_json, captured_at FROM job_board_snapshots ORDER BY id DESC LIMIT ${LATEST_JOB_BOARD_LIMIT}`;

/** Keep this many newest snapshots. Older rows are removed a few at a time on each sync. */
export const JOB_BOARD_KEEP = 48;

/** How many old snapshot rows one reader sync may delete. */
export const JOB_BOARD_PRUNE_BATCH = 25;

export const PRUNE_JOB_BOARD_SQL = `DELETE FROM job_board_snapshots
  WHERE id IN (SELECT id FROM job_board_snapshots ORDER BY id ASC LIMIT ${JOB_BOARD_PRUNE_BATCH})
  AND id < COALESCE((SELECT id FROM job_board_snapshots ORDER BY id DESC LIMIT 1 OFFSET ${JOB_BOARD_KEEP - 1}), 0)`;

type SnapshotRow = { repair_orders_json?: unknown };

export function pickLatestJobBoard<T extends SnapshotRow>(rows: readonly T[] | null | undefined): T | null {
  for (const row of rows ?? []) {
    const raw = row?.repair_orders_json;
    if (raw == null) continue;
    const text = typeof raw === "string" ? raw : String(raw);
    if (text.length > 2 && text !== "[]") return row;
  }
  return null;
}

type SnapshotDb = {
  prepare(sql: string): {
    all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  };
};

export async function readLatestJobBoard<T extends SnapshotRow>(db: SnapshotDb): Promise<T | null> {
  const rows = await db.prepare(LATEST_JOB_BOARD_SQL).all<T>();
  return pickLatestJobBoard(rows.results);
}
