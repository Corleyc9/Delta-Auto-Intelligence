"use client";

import { useCallback, useEffect, useState } from "react";
import { SHARED_TECH_USERNAME } from "@/app/lib/tech-session";
import { SCAN_REQUEST_POLL_MS, boardScanStatusText, scanRequestActive, type ScanRequestView } from "./bayscan";
import { cardColor } from "./colors";
import { hiddenFromTech, wallEnd } from "./scheduler";
import SuggestionBox from "./SuggestionBox";
import { ApptDetails, apptSummary } from "./ApptDetails";
import DtcBox, { CheckinList } from "./DtcBox";
import { checkinRo, type Checkin } from "./dtc";
import { latestByRo, type IdentifixRequest } from "./identifix";
import { IdentifixResults } from "./IdentifixPanel";
import type { Suggestion } from "./suggestions";
import { JobFacts } from "./JobFacts";
import TechBoardPanel, { type Board } from "./TechBoardPanel";

// /tech: shop schedule (username tech) is the whole board, view only. A personal PIN still updates that tech's own jobs.
// The server limits a tech session to /tech and /api/tech.

type Job = { ro: string; roNumber?: string; jobName?: string; customer: string; vehicle: string; label: string; status: string; startMinute: number; durationMinutes: number; jobOrder?: number; jobDetail?: string | null;
  laborGuideHours: number; techEstimateHours?: number | null; apptKey?: string | null; apptInfo?: string | null; custom?: boolean; title?: string; linkedRo?: string | null; carriedOver?: boolean; detailUrl: string };
type PoolJob = { ro: string; roNumber?: string; jobName?: string; customer: string; vehicle: string; label: string; hours: number; durationMinutes: number };
type Data = {
  signedIn: boolean; version?: string; techs?: { initials: string; name: string }[];
  sharedUsername?: string; scheduleLogin?: boolean; role?: "personal" | "shared"; schedule?: Board;
  today?: string; tech?: { initials: string; name: string; dayStartMinute: number }; jobs?: Job[]; pool?: PoolJob[];
  updates?: { ro: string; kind: string; percentComplete: number | null; comment?: string; createdAt?: string }[];
  timeOff?: { id: number; date: string; startMinute: number; endMinute: number; allDay: boolean; reason: string }[];
  suggestions?: Suggestion[];
  /** v1.6.15: Worker var IDENTIFIX_FOR_TECHS="1" turns DTC/Identifix + check-in scan on for techs (off by default). */
  features?: { identifix?: boolean; identifixResults?: boolean }; checkins?: Checkin[];
  /** v1.6.17: only sent when IDENTIFIX_RESULTS_FOR_TECHS="1". */ identifixRequests?: IdentifixRequest[];
  requests?: { id: number; ro: string; status: string; createdAt: string }[];
  scanRequest?: ScanRequestView | null;
};
const ISSUES = ["Need parts", "Wrong part", "Need help", "Waiting approval", "Found more work", "Found an issue, attempting to fix", "Done", "Diag Done"];
const TAP_FLAGS = ["Need parts", "Need help", "Waiting approval", "Found more work", "Found an issue, attempting to fix"];
const clock = (dayStart: number, minute: number) => {
  const total = dayStart + minute, h = Math.floor(total / 60), m = total % 60;
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};
const hoursText = (minutes: number) => `${(Math.round(minutes / 6) / 10).toFixed(1)}h`;
export default function TechPage({ initial }: { initial?: Data }) {
  const [data, setData] = useState<Data | null>(initial ?? null);
  const [initials, setInitials] = useState(SHARED_TECH_USERNAME);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openRo, setOpenRo] = useState<string | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [comments, setComments] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    if (initial) return;
    fetch("/api/tech", { cache: "no-store" }).then((r) => r.json()).then((payload: Data) => setData(payload)).catch(() => setError("Could not load"));
  }, [initial]);
  const scanHot = Boolean(data?.scanRequest && scanRequestActive(data.scanRequest.status));
  useEffect(() => { load(); const timer = setInterval(load, scanHot ? SCAN_REQUEST_POLL_MS : 60000); return () => clearInterval(timer); }, [load, scanHot]);

  async function post(body: Record<string, unknown>) {
    if (initial) return null;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/tech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { setError(payload.error || "Something went wrong"); return null; }
      setData(payload); return payload;
    } finally { setBusy(false); }
  }

  if (!data) return <main className="tech-page"><p>Loading…</p></main>;
  if (!data.signedIn) {
    return (
      <main className="tech-page tech-login">
        <div className="tech-login-card">
          <p className="panel-kicker">DELTA AUTO · TECH</p>
          <h1>Sign in</h1>
          <label>Username<input value={initials} autoComplete="username" onChange={(event) => setInitials(event.target.value.trim())} /></label>
          <label>PIN<input type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
            onKeyDown={(event) => { if (event.key === "Enter" && initials && pin) post({ action: "login", username: initials, initials, pin }).then(() => setPin("")); }} /></label>
          <p className="tech-hint">Shop schedule is username {data.sharedUsername || SHARED_TECH_USERNAME}. Your own initials still open your jobs so you can mark % done.</p>
          {error && <p className="tech-error">{error}</p>}
          <button className="tb-primary" disabled={busy || !initials || pin.length < 4} onClick={async () => { await post({ action: "login", username: initials, initials, pin }); setPin(""); }}>Open the schedule</button>
          <small>Build {data.version}</small>
        </div>
      </main>
    );
  }
  const tech = data.tech!;
  const shared = data.role === "shared";
  const latest = (ro: string) => data.updates?.find((update) => update.ro === ro);
  const mine = (data.jobs ?? []).filter((job) => !hiddenFromTech(job)).sort((a, b) => a.startMinute - b.startMinute || (a.jobOrder ?? 0) - (b.jobOrder ?? 0));
  const scheduleOpen = shared || showSchedule;
  return (
    <main className={`tech-page ${scheduleOpen ? "tech-schedule-page" : "tech-my-page"}`}>
      <header className="tech-head">
        <div><p className="panel-kicker">DELTA AUTO · TECH · Build {data.version}</p><h1>{shared ? "Shop schedule" : tech.name}</h1>
          <p>{shared ? "View only. Every tech, every day." : new Date(`${data.today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" })}</p></div>
        <div className="tech-head-actions">
          <div className="tb-bayscan-bar" data-testid="bayscan-tech">
            <button type="button" className="tb-bayscan-btn" data-testid="bayscan-tech-button" disabled={busy}
              onClick={() => void post({ action: "bayscan-scan-request" })}>Bay Scan</button>
            {data.scanRequest ? <p className="tb-bayscan-status" data-testid="bayscan-tech-status" data-status={data.scanRequest.status} role="status">{boardScanStatusText(data.scanRequest)}</p> : null}
          </div>
          <button type="button" className="tech-signout" onClick={() => post({ action: "logout" }).then(() => { setData(null); setShowSchedule(false); fetch("/api/tech").then((r) => r.json()).then(setData); })}>Sign out</button>
        </div>
      </header>
      {error && <p className="tech-error">{error}</p>}
      {!shared && <section className="tech-section tech-my" data-testid="tech-my-jobs">
        <div className="tech-my-head">
          <h2>My jobs</h2>
          <button type="button" className="tech-schedule-toggle" data-testid="tech-schedule-toggle" aria-pressed={showSchedule}
            onClick={() => setShowSchedule((open) => !open)}>{showSchedule ? "Hide full schedule" : "Full schedule"}</button>
        </div>
        {mine.length === 0 && <p className="tb-empty">Nothing on your column today.</p>}
        <ul className="tech-jobs">{mine.map((job) => {
          const update = latest(job.ro);
          const pct = update?.percentComplete ?? null;
          const note = comments[job.ro] ?? "";
          return (
            <li key={job.ro} className="tech-job" style={{ borderLeftColor: cardColor(job, update?.kind) }}>
              <div className="tech-job-main" role="button" aria-expanded={openRo === job.ro} tabIndex={0} onClick={() => setOpenRo(openRo === job.ro ? null : job.ro)}>
                <span className="tech-time">{job.status === "front-office" || job.startMinute < 0 ? (job.startMinute > -90 && job.startMinute < 0 ? "7–8 AM" : "6–7 AM · Front office") : <>{clock(tech.dayStartMinute, job.startMinute)} – {clock(tech.dayStartMinute, wallEnd(job.startMinute, job.durationMinutes))}</>}</span>
                <strong>RO#{job.custom ? (job.linkedRo || job.ro) : (job.roNumber || job.ro)}{job.jobName ? ` · ${job.jobName}` : ""}</strong>
                <span>{job.vehicle || "Vehicle not listed"}{pct !== null ? ` · ${pct}%` : ""}{job.carriedOver ? " · Carried over" : ""}{String(job.apptKey || "").startsWith("Y|") ? " · 🔒 Customer coming" : ""}</span>
                {apptSummary(job.apptInfo) && <span className="tech-appt">📋 {apptSummary(job.apptInfo)}</span>}
              </div>
              <JobFacts detail={job.jobDetail} />
              {!job.custom && <div className="tech-tap" data-testid="tech-tap">{[25, 50, 75].map((value) => (
                <button key={value} type="button" className={pct === value ? "active" : ""} disabled={busy} aria-label={`Mark ${value}% complete`}
                  onClick={() => post({ action: "update", ro: job.ro, kind: "note", percentComplete: value })}>{value}%</button>
              ))}<button type="button" className={pct === 100 ? "active" : ""} disabled={busy} aria-label="Mark Done"
                onClick={() => post({ action: "update", ro: job.ro, kind: job.status === "diag" ? "Diag Done" : "Done", percentComplete: 100 })}>Done</button></div>}
              {!job.custom && <div className="tech-flags" data-testid="tech-flags">{TAP_FLAGS.map((flag) => (
                <button key={flag} type="button" className={update?.kind === flag ? "active" : ""} disabled={busy}
                  onClick={() => post({ action: "update", ro: job.ro, kind: flag, percentComplete: pct, comment: "" })}>{flag}</button>
              ))}</div>}
              {!job.custom && <label className="tb-comment">Comment (optional)<textarea rows={2} value={note} placeholder="Optional note for the writers"
                onChange={(event) => setComments({ ...comments, [job.ro]: event.target.value })} /></label>}
              {!job.custom && note.trim() && <button type="button" className="tech-comment-send" disabled={busy}
                onClick={() => post({ action: "update", ro: job.ro, kind: "note", percentComplete: pct, comment: note }).then((ok) => { if (ok) setComments({ ...comments, [job.ro]: "" }); })}>Send comment</button>}
              {openRo === job.ro && job.custom && <ApptDetails info={job.apptInfo} />}
              {openRo === job.ro && !job.custom && <TechTicket key={job.ro} identifix={Boolean(data.features?.identifix)} checkin={(data.checkins ?? []).find((item) => item.ro === checkinRo(job))} identifixResult={data.features?.identifixResults ? latestByRo(data.identifixRequests ?? []).get(checkinRo(job)) ?? null : null} job={job} latest={update} busy={busy} post={post} dayStart={tech.dayStartMinute} />}
            </li>
          );
        })}</ul>
      </section>}
      {scheduleOpen && data.schedule && <TechBoardPanel mode="tech" viewerInitials={shared ? "" : tech.initials} initial={data.schedule} onTechUpdate={(body) => post(body)} />}
      {!shared && <section className="tech-section tech-my">
        <SuggestionBox mode="tech" suggestions={data.suggestions ?? []} busy={busy} onSubmit={(value) => post({ action: "suggest", ...value })} />
      </section>}
    </main>
  );
}

/** v1.6.12: the writer ticket card's controls for the tech's own job (status, % complete, tech estimate, comment, Tekmetric link).
 *  Writer-only controls (move/resize, remove, unpin, add block, RO search, PINs) are not here. */
function TechTicket({ job, latest, busy, post, dayStart, identifix = false, checkin, identifixResult }: { job: Job; identifix?: boolean; checkin?: Checkin; identifixResult?: IdentifixRequest | null; latest?: { kind: string; percentComplete: number | null; comment?: string };
  busy: boolean; post: (body: Record<string, unknown>) => Promise<unknown>; dayStart: number }) {
  const [percent, setPercent] = useState(latest?.percentComplete?.toString() ?? "");
  const [estimate, setEstimate] = useState(job.techEstimateHours?.toString() ?? "");
  const [comment, setComment] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  async function save(issue?: string) {
    const chosen = issue ?? kind;
    const ok = await post({ action: "update", ro: job.ro, kind: chosen ?? "note", percentComplete: percent === "" ? null : Number(percent), comment,
      techEstimateHours: estimate === "" ? null : Number(estimate) });
    if (ok) { setSaved(`Saved${chosen ? ` · ${chosen}` : ""}`); setComment(""); }
  }
  return (
    <div className="tech-ticket" data-testid="tech-ticket">
      <ApptDetails info={job.apptInfo} />
      <JobFacts detail={job.jobDetail} />
      <dl className="tb-facts">
        <div><dt>Customer</dt><dd>{job.customer || "—"}</dd></div>
        <div><dt>Label</dt><dd>{job.label || "Unlabeled"}</dd></div>
        <div><dt>Labor hours</dt><dd>{job.laborGuideHours > 0 ? `${job.laborGuideHours.toFixed(1)}h (from RO)` : "Not on RO"}</dd></div>
        <div><dt>Scheduled</dt><dd>{job.startMinute < 0 ? "Front office row" : `${hoursText(job.durationMinutes)} · ${clock(dayStart, job.startMinute)} – ${clock(dayStart, wallEnd(job.startMinute, job.durationMinutes))}`}</dd></div>
      </dl>
      {job.status === "preset" && <p className="tb-pinned-note">Pre-Set appointment: the customer is coming at this time.</p>}
      {job.detailUrl ? <a className="tb-link" href={job.detailUrl} target="_blank" rel="noreferrer">Open in Tekmetric →</a> : null}
      {identifix && <CheckinList checkin={checkin} vehicle={job.vehicle} />}
      {identifix && !(checkin?.codes.length) && <DtcBox vehicle={job.vehicle} />}{/* v1.6.18: one code place — the box only shows when there are no check-in codes */}
      {identifixResult && <IdentifixResults request={identifixResult} />}
      <div className="tb-section"><small>Status</small>
        <div className="tb-issues tech-issues">{ISSUES.map((issue) => <button key={issue} className={kind === issue ? "active" : ""} disabled={busy}
          onClick={() => { setKind(issue); void save(issue); }}>{issue}</button>)}</div>
      </div>
      <div className="tb-fields">
        <label>% complete<input type="number" inputMode="numeric" min={0} max={100} value={percent} onChange={(event) => setPercent(event.target.value)} /></label>
        <label>My estimate (h)<input type="number" inputMode="decimal" min={0} step={0.25} value={estimate} placeholder={job.laborGuideHours.toFixed(1)} onChange={(event) => setEstimate(event.target.value)} /></label>
      </div>
      <label className="tb-comment">Comment<textarea rows={3} value={comment} onChange={(event) => setComment(event.target.value)} placeholder="What's going on with this ticket? (writers see this)" /></label>
      {latest?.comment ? <p className="tech-last-comment">Last note: {latest.comment}</p> : null}
      <div className="tb-drawer-foot"><span>{saved || (latest && latest.kind !== "note" ? `Last status: ${latest.kind}` : "Saved to the board only. Nothing goes to Tekmetric.")}</span>
        <button className="tb-primary" disabled={busy} onClick={() => void save()}>Save</button></div>
    </div>
  );
}
