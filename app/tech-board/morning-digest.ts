import { morningDigestText } from "./digest.ts";
import { postCard } from "./events.ts";
import { UNASSIGNED } from "./scheduler.ts";
import { digestDue, shopClock } from "./shop-time.ts";
import { initializeTechBoard, loadJobs, loadTechs, techBoardDb } from "./store.ts";

const card = (text: string) => ({
  type: "message",
  attachments: [{ contentType: "application/vnd.microsoft.card.adaptive",
    content: { type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text, wrap: true }] } }],
});

/** Weekday 7:30 AM Central. One card. Skips Saturday and Sunday. Does not write to Tekmetric. */
export async function runMorningDigest(env: { DB?: unknown; TEAMS_SCHEDULE_WEBHOOK_URL?: unknown }, scheduledTime?: number) {
  if (!env?.DB) return { sent: false };
  const clock = shopClock(new Date(scheduledTime || Date.now()));
  if (!digestDue(clock)) return { sent: false };
  const db = env.DB as Awaited<ReturnType<typeof techBoardDb>>;
  await initializeTechBoard(db);
  const saved = await db.prepare(`SELECT value FROM board_settings WHERE key = 'morning_digest'`).first<{ value?: string }>().catch(() => null);
  if (saved?.value === clock.date) return { sent: false };
  const url = typeof env.TEAMS_SCHEDULE_WEBHOOK_URL === "string" ? env.TEAMS_SCHEDULE_WEBHOOK_URL.trim() : "";
  if (!url) return { sent: false };
  const [jobs, techs] = await Promise.all([loadJobs(db), loadTechs(db)]);
  const columns = techs.filter((tech) => tech.active).map((tech) => ({
    name: tech.name,
    jobs: jobs.filter((job) => !job.hidden && job.laneDate === clock.date && job.tech === tech.initials && job.startMinute >= 0 && job.status !== "front-office")
      .sort((a, b) => a.startMinute - b.startMinute)
      .map((job) => ({ ro: job.roNumber || job.ro, vehicle: job.vehicle, job: job.custom ? (job.title || "Custom") : job.jobName, hours: job.durationMinutes / 60 })),
  }));
  const seen = new Set<string>();
  const needs = jobs.filter((job) => !job.hidden && !job.custom && (job.needsPlacing || job.tech === UNASSIGNED)).filter((job) => {
    if (seen.has(job.ro)) return false;
    seen.add(job.ro);
    return true;
  }).map((job) => ({ ro: job.roNumber || job.ro, vehicle: job.vehicle, job: job.jobName || "", why: job.needsPlacing || "Unassigned" }));
  const result = await postCard(url, card(morningDigestText({ label: clock.label, columns, needs })), fetch);
  if (!result.ok) return { sent: false };
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO board_settings (key, value, updated_at) VALUES ('morning_digest', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(clock.date, now).run();
  return { sent: true };
}
