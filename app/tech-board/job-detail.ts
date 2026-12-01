/** Read-only job facts copied from the reader snapshot. Nothing here is written back to Tekmetric. */

export type LaborLine = { name: string; hours: number };
export type JobDetail = { concern: string; partsStatus: string; laborLines: LaborLine[] };

const text = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function readJobDetail(raw: Record<string, unknown> | null | undefined): JobDetail | null {
  if (!raw) return null;
  const concern = text(raw.concern ?? raw.customerConcern ?? raw.complaint, 500);
  const partsStatus = text(raw.partsStatus, 120);
  const rows = Array.isArray(raw.laborLines) ? raw.laborLines : Array.isArray(raw.labor) ? raw.labor : [];
  const laborLines = rows.map((row) => {
    const item = row && typeof row === "object" ? row as Record<string, unknown> : {};
    const name = text(item.name ?? item.description ?? item.laborName, 120);
    const hours = Math.round((Number(item.hours) || 0) * 100) / 100;
    return name || hours > 0 ? { name: name || "Labor", hours: Math.max(0, hours) } : null;
  }).filter((line): line is LaborLine => Boolean(line)).slice(0, 20);
  if (!concern && !partsStatus && !laborLines.length) return null;
  return { concern, partsStatus, laborLines };
}

export function mergeJobDetails(details: Array<JobDetail | null | undefined>): JobDetail | null {
  const concern = [...new Set(details.map((item) => item?.concern || "").filter(Boolean))].join(" · ").slice(0, 500);
  const partsStatus = [...new Set(details.map((item) => item?.partsStatus || "").filter(Boolean))].join(" · ").slice(0, 120);
  const laborLines = details.flatMap((item) => item?.laborLines ?? []).slice(0, 20);
  if (!concern && !partsStatus && !laborLines.length) return null;
  return { concern, partsStatus, laborLines };
}

export function packJobDetail(detail: JobDetail | null | undefined) {
  if (!detail || (!detail.concern && !detail.partsStatus && !detail.laborLines.length)) return null;
  return JSON.stringify(detail);
}

/** Keep the reader's job fields the board needs, including concern, parts, and labor lines. */
export function sanitizeReaderJob(job: Record<string, unknown>, index: number) {
  const detail = readJobDetail(job);
  return {
    jobId: String(job.jobId ?? job.id ?? index + 1).slice(0, 40),
    name: text(job.name, 80),
    techInitials: job.techInitials ? String(job.techInitials).slice(0, 4).toUpperCase() : null,
    hours: Math.max(0, Number(job.hours) || 0),
    order: Number(job.order) || index + 1,
    completed: Boolean(job.completed),
    technician: job.technician ? text(job.technician, 60) : null,
    authorized: job.authorized === true,
    loggedSeconds: Number.isFinite(Number(job.loggedSeconds)) && job.loggedSeconds !== null ? Math.max(0, Math.round(Number(job.loggedSeconds))) : null,
    ...(detail?.concern ? { concern: detail.concern } : {}),
    ...(detail?.partsStatus ? { partsStatus: detail.partsStatus } : {}),
    ...(detail?.laborLines.length ? { laborLines: detail.laborLines } : {}),
  };
}

export function parseJobDetail(value: string | null | undefined): JobDetail | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as JobDetail;
    return readJobDetail(parsed as unknown as Record<string, unknown>);
  } catch { return null; }
}
