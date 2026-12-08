import {
  GP_PER_HOUR_GOAL,
  GP_PER_HOUR_MINIMUM,
  gpPerHourBand,
} from "./goals.ts";
import type { TicketAudit, TicketFinding } from "./types.ts";

const GP_HOUR_CAUSE = /gp\s*per|gp\s*\/\s*h/i;

export function gpPerHourFinding(value: number): TicketFinding | null {
  const band = gpPerHourBand(value);
  if (band === "low") {
    return {
      code: "low-gp-per-hour",
      severity: "critical",
      title: `GP per hour is $${value.toFixed(2)}`,
      detail: `Below the $${GP_PER_HOUR_MINIMUM} minimum needed for a 15% net. Review billed time, labor rate, parts margin, and discounts before sending the estimate.`,
      estimatedImpact: 0,
    };
  }
  if (band === "caution") {
    return {
      code: "gp-per-hour-caution",
      severity: "warning",
      title: `GP per hour is $${value.toFixed(2)}`,
      detail: `Between the $${GP_PER_HOUR_MINIMUM} minimum and the $${GP_PER_HOUR_GOAL} goal.`,
      estimatedImpact: 0,
    };
  }
  return null;
}

/** Re-judge stored audits with the current bands, including rows the reader scored at the old $170 line. */
export function applyGpPerHourJudgment<T extends Pick<TicketAudit, "grossProfitPerHour" | "findings" | "status">>(
  audit: T,
): T {
  const finding = gpPerHourFinding(audit.grossProfitPerHour);
  const findings = audit.findings.filter(
    (item) => item.code !== "low-gp-per-hour" && item.code !== "gp-per-hour-caution",
  );
  if (finding) findings.push(finding);
  return {
    ...audit,
    findings,
    status: findings.length ? "review" : "clear",
  };
}

/** Drop a GP/hr cause the reader stored under an older threshold and apply the current band. */
export function replaceGpPerHourCause(causes: string[], gpPerHour: number, hoursSold: number): string[] {
  const kept = causes.filter((cause) => !GP_HOUR_CAUSE.test(cause));
  if (!(hoursSold > 0)) return kept;
  const band = gpPerHourBand(gpPerHour);
  if (band === "low") kept.push("Low GP per billed hour");
  else if (band === "caution") kept.push("GP per hour below goal");
  return kept;
}
