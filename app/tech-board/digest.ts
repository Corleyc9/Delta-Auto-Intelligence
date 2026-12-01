/** One short weekday morning card. Pure so it can be tested without the database. */

export type DigestJob = { ro: string; vehicle: string; job: string; hours: number };
export type DigestColumn = { name: string; jobs: DigestJob[] };
export type DigestNeed = { ro: string; vehicle: string; job: string; why: string };

const line = (job: DigestJob) => `RO#${job.ro}${job.vehicle ? ` ${job.vehicle}` : ""}${job.job ? ` · ${job.job}` : ""} · ${(job.hours).toFixed(1)}h`;

export function morningDigestText(input: { label: string; columns: DigestColumn[]; needs: DigestNeed[] }) {
  const columns = input.columns.map((column) => {
    const shown = column.jobs.slice(0, 6).map(line);
    const extra = column.jobs.length - shown.length;
    const body = shown.length ? shown.join("\n") : "Nothing scheduled";
    return `${column.name}\n${body}${extra > 0 ? `\n+${extra} more` : ""}`;
  });
  const needs = input.needs.slice(0, 8);
  const extraNeeds = input.needs.length - needs.length;
  const needLines = needs.length
    ? needs.map((item) => `RO#${item.ro}${item.vehicle ? ` ${item.vehicle}` : ""}${item.job ? ` · ${item.job}` : ""}${item.why ? ` — ${item.why}` : ""}`).join("\n")
    : "None";
  return [
    `Morning board · ${input.label}`,
    ...columns,
    `Needs placing / Unassigned (${input.needs.length})`,
    needLines + (extraNeeds > 0 ? `\n+${extraNeeds} more` : ""),
  ].join("\n\n");
}
