"use client";

import { parseJobDetail } from "./job-detail";

/** Concern, parts, and labor lines. Read-only. */
export function JobFacts({ detail }: { detail?: string | null }) {
  const parsed = parseJobDetail(detail);
  if (!parsed) return null;
  return (
    <div className="tb-job-facts" data-testid="job-facts">
      {parsed.concern ? <p><b>Concern</b> {parsed.concern}</p> : null}
      {parsed.partsStatus ? <p><b>Parts</b> {parsed.partsStatus}</p> : null}
      {parsed.laborLines.length > 0 ? (
        <ul>{parsed.laborLines.map((line, index) => (
          <li key={`${index}-${line.name}`}>{line.name}{line.hours ? ` · ${line.hours.toFixed(1)}h` : ""}</li>
        ))}</ul>
      ) : null}
    </div>
  );
}
