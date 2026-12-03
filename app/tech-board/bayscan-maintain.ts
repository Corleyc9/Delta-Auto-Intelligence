// v1.6.21: reader-sync and cron entry. Re-match lives in bayscan-rematch.ts so tests can run it without the scheduler.
import { r2Bucket } from "../lib/r2.ts";
import { backfillAttachJobs, backfillPhotoJobs, rematchUnmatchedScans } from "./bayscan-rematch.ts";
import { loadRecentRos, scanCandidates } from "./bayscan-recent.ts";
import { loadRoVins } from "./bayscan-store.ts";
import type { OpenRo } from "./bayscan.ts";
import { initializeTechBoard, loadSyncedRos, techBoardDb } from "./store.ts";

type Db = Parameters<typeof loadRoVins>[0];
type Bucket = Parameters<typeof backfillAttachJobs>[3];

export async function runBayScanMaintenance(db: Db, bucket?: Bucket, nowIso = new Date().toISOString()) {
  await initializeTechBoard(db as never);
  const ros = await loadSyncedRos(db as never) as OpenRo[];
  const vins = await loadRoVins(db);
  // v1.6.42: a held or unmatched scan only auto-attaches to a WIP or Estimate RO created in the last 2 days.
  const attached = await rematchUnmatchedScans(db, scanCandidates(ros, await loadRecentRos(db, Date.parse(nowIso))), vins, nowIso, bucket);
  const queued = await backfillAttachJobs(db, ros, nowIso, bucket);
  const photos = await backfillPhotoJobs(db, ros, nowIso);
  return { attached, queued, photos };
}

/** Fast path for the reader's recent-RO poll: re-check waiting scans against the new VINs and nothing else. */
export async function rematchRecentScans(db: Db, bucket?: Bucket, nowIso = new Date().toISOString()) {
  await initializeTechBoard(db as never);
  const ros = await loadSyncedRos(db as never) as OpenRo[];
  const candidates = scanCandidates(ros, await loadRecentRos(db, Date.parse(nowIso)));
  return rematchUnmatchedScans(db, candidates, await loadRoVins(db), nowIso, bucket);
}

/** Cron entry. Reader syncs also call runBayScanMaintenance directly. */
export async function runBayScanCron(env: { DB?: unknown; BUCKET?: unknown; delta_auto_lot_walks?: unknown }) {
  if (!env?.DB) return { attached: 0, queued: 0 };
  const db = env.DB as Awaited<ReturnType<typeof techBoardDb>>;
  return runBayScanMaintenance(db, r2Bucket(env as Record<string, unknown>) as Bucket);
}
