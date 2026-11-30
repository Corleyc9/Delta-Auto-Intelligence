/** The schedule a tech may see. Writer inboxes, PIN status, and scan-attach tools stay off this object. */
export function techScheduleFrom<T extends { today: string; days: string[]; date: string; techs: unknown; jobs: unknown; updates?: unknown; timeOff?: unknown; unassigned: string; lunch?: unknown; version?: string }>(full: T) {
  return {
    today: full.today, days: full.days, date: full.date, techs: full.techs, jobs: full.jobs,
    updates: full.updates, timeOff: full.timeOff, unassigned: full.unassigned, lunch: full.lunch, version: full.version,
  };
}
