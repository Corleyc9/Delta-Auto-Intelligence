// Weekday start-time pings for the shop bot. The worker only lists due blocks and remembers which start was pinged.
// The bot posts to Teams. Nothing here sends a card.
import { isBlocked, isLockedJob, UNASSIGNED } from "./scheduler.ts";
import { shopClock } from "./shop-time.ts";

export type StartPingJob = {
  ro: string;
  roNumber: string;
  vehicle: string;
  jobName: string;
  label: string;
  tech: string;
  laneDate: string;
  startMinute: number;
  status: string;
  startedAt: string | null;
  hidden?: boolean;
  custom?: boolean;
  apptKey?: string | null;
};

export type StartPingProgress = { percent: number | null; done: boolean };
export type StartPingMark = { ro: string; laneDate: string; startMinute: number };

export type DueStartBlock = {
  id: string;
  ro: string;
  vehicle: string;
  jobName: string;
  tech: string;
  techName: string;
  start: string;
  startMinute: number;
  status: string;
  percent: number | null;
};

const DAY_START = 480;

/** "9:30 AM" from minutes after midnight. */
export function startClockLabel(minuteOfDay: number) {
  const total = ((minuteOfDay % 1440) + 1440) % 1440;
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  return `${((hour + 11) % 12) + 1}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

export function clampWindowMinutes(value: unknown) {
  if (value === undefined || value === null || value === "") return 5;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) return null;
  return minutes;
}

function realWorkStart(job: StartPingJob, progress: StartPingProgress | undefined) {
  if (job.hidden || job.custom) return false;
  if (!job.tech || job.tech === UNASSIGNED || job.startMinute < 0) return false;
  if (job.status === "front-office" || job.status === "waiting" || job.status === "custom") return false;
  if (isLockedJob(job) || isBlocked(job.label)) return false;
  if (job.startedAt) return false;
  if (progress?.done) return false;
  if ((progress?.percent ?? 0) > 0) return false;
  return true;
}

/** Today's blocks whose start fell in the last `windowMinutes`, not yet pinged at that start. Weekends return nothing. */
export function dueStartBlocks(input: {
  now: Date;
  windowMinutes: number;
  jobs: StartPingJob[];
  techs: { initials: string; name: string; dayStartMinute?: number }[];
  progress: Record<string, StartPingProgress>;
  pinged: StartPingMark[];
}) {
  const clock = shopClock(input.now);
  const windowMinutes = input.windowMinutes;
  if (clock.weekend) return { weekend: true as const, date: clock.date, windowMinutes, blocks: [] as DueStartBlock[] };
  const nowMinute = clock.hour * 60 + clock.minute;
  const names = new Map(input.techs.map((tech) => [tech.initials, tech.name]));
  const dayStart = input.techs.find((tech) => tech.dayStartMinute)?.dayStartMinute ?? DAY_START;
  const seen = new Set(input.pinged.filter((row) => row.laneDate === clock.date).map((row) => `${row.ro}|${row.startMinute}`));
  const blocks = input.jobs.filter((job) => job.laneDate === clock.date && realWorkStart(job, input.progress[job.ro])).flatMap((job) => {
    const startOfDay = dayStart + job.startMinute;
    if (startOfDay > nowMinute || startOfDay < nowMinute - windowMinutes) return [];
    if (seen.has(`${job.ro}|${job.startMinute}`)) return [];
    const percent = input.progress[job.ro]?.percent ?? null;
    return [{
      id: job.ro,
      ro: job.roNumber || job.ro,
      vehicle: job.vehicle,
      jobName: job.jobName,
      tech: job.tech,
      techName: names.get(job.tech) || job.tech,
      start: startClockLabel(startOfDay),
      startMinute: job.startMinute,
      status: job.status,
      percent,
    }];
  }).sort((a, b) => a.startMinute - b.startMinute || a.tech.localeCompare(b.tech) || a.id.localeCompare(b.id));
  return { weekend: false as const, date: clock.date, windowMinutes, blocks };
}

/** Remember the block's current start. A later move is a different start, so it can ping again. */
export function marksForIds(jobs: StartPingJob[], ids: string[], date: string) {
  const today = new Map(jobs.filter((job) => job.laneDate === date && !job.hidden).map((job) => [job.ro, job]));
  const marked: StartPingMark[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const job = today.get(id);
    if (!job) { missing.push(id); continue; }
    marked.push({ ro: job.ro, laneDate: job.laneDate, startMinute: job.startMinute });
  }
  return { marked, missing };
}
