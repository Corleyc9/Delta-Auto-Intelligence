import { botAuth, botToBoardAction } from "@/app/lib/bot-auth";
import { runtimeEnv } from "@/app/lib/runtime";
import { boardAction, boardPayload } from "@/app/tech-board/actions";
import { chicagoDate, shopDays } from "@/app/tech-board/scheduler";
import { parseJobDetail } from "@/app/tech-board/job-detail";
import { recordSuggestionEvent } from "@/app/tech-board/events";
import { clampWindowMinutes, dueStartBlocks, marksForIds } from "@/app/tech-board/start-pings";
import { shopClock } from "@/app/tech-board/shop-time";
import { suggestionArchive, suggestionUpdate } from "@/app/tech-board/suggestions";
import { sendInstant } from "@/app/tech-board/teams-notify";
import { claimIdentifixRequest, finishIdentifixRequest, getIdentifixRequest, initializeTechBoard, loadIdentifixRequests, loadJobs, loadLatestUpdates, loadScheduleRequests, loadStartPings, loadSuggestions, loadTechs, recomputeTechBoard, saveStartPings, techBoardDb } from "@/app/tech-board/store";
import { parseIdentifixResult } from "@/app/tech-board/identifix";
import { botUnmatchedScans } from "@/app/tech-board/bayscan";

const IDENTIFIX_BOT_ACTIONS = ["list-identifix-requests", "claim-identifix-request", "post-identifix-result", "fail-identifix-request"];

/** v1.6.17: the assistant's Identifix queue. Board D1 only. */
async function identifixBotAction(body: Record<string, unknown>, actor: string) {
  const db = await techBoardDb();
  await initializeTechBoard(db);
  const now = new Date().toISOString();
  const action = String(body.action);
  if (action === "list-identifix-requests") {
    const requests = await loadIdentifixRequests(db, "queued");
    return Response.json({ ok: true, requests: requests.map(({ id, ro, customer, vehicle, codes, symptom, requestedBy, requestedAt }) => ({ id, ro, customer, vehicle, codes, symptom, requestedBy, requestedAt })) });
  }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: `${action} needs id` }, { status: 400 });
  const current = await getIdentifixRequest(db, id);
  if (!current) return Response.json({ error: "No such Identifix request" }, { status: 404 });
  if (action === "claim-identifix-request") {
    const claimed = await claimIdentifixRequest(db, id, actor, now);
    if (!claimed) return Response.json({ error: `Request ${id} is ${current.status}, not queued` }, { status: 409 });
    return Response.json({ ok: true, request: claimed });
  }
  if (current.status === "done" || current.status === "failed") return Response.json({ error: `Request ${id} is already ${current.status}` }, { status: 409 });
  if (action === "post-identifix-result") {
    if (body.ro !== undefined && String(body.ro).replace(/\D/g, "") !== current.ro) return Response.json({ error: `ro does not match request ${id} (RO#${current.ro})` }, { status: 400 });
    const result = parseIdentifixResult(body);
    if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
    return Response.json({ ok: true, request: await finishIdentifixRequest(db, id, { result }, now) });
  }
  return Response.json({ ok: true, request: await finishIdentifixRequest(db, id, { failReason: String(body.reason || "Lookup failed") }, now) });
}

// Teams bot API: writer-level Tech Board changes with a bearer key (Worker secret TECH_BOARD_BOT_KEY).
// Board D1 tables only — never Tekmetric. Every change is logged with source='teams-bot'.
// Tech PIN sessions can't reach this path (server gate in worker/index.ts allows only /tech and /api/tech).

async function authorize(request: Request) {
  const env = await runtimeEnv().catch(() => ({} as Record<string, unknown>));
  return botAuth(request.headers.get("authorization"), env.TECH_BOARD_BOT_KEY);
}

/** GET ?date=YYYY-MM-DD → that day's board (jobs, time off, techs). */
export async function GET(request: Request) {
  const denied = await authorize(request);
  if (denied) return denied;
  const db = await techBoardDb();
  await initializeTechBoard(db);
  if ((await loadJobs(db)).length === 0) await recomputeTechBoard(db);
  const board = await boardPayload(db, new URL(request.url).searchParams.get("date"));
  return Response.json({
    date: board.date, days: board.days, version: board.version, startDate: board.startDate, techs: board.techs.filter((tech) => tech.active).map((tech) => ({ initials: tech.initials, name: tech.name })),
    jobs: board.jobs.filter((job) => job.laneDate === board.date).map((job) => {
      const detail = parseJobDetail(job.jobDetail);
      return { ro: job.ro, roNumber: job.roNumber, jobName: job.jobName,
        customer: job.customer, vehicle: job.vehicle, tech: job.tech, startMinute: job.startMinute, durationMinutes: job.durationMinutes,
        status: job.status, carriedOver: job.carriedOver, custom: job.custom, title: job.title, linkedRo: job.custom ? job.linkedRo : undefined,
        percentComplete: board.updates.find((update) => update.ro === job.ro)?.percentComplete ?? null,
        jobDetail: job.jobDetail ?? null, concern: detail?.concern || "", partsStatus: detail?.partsStatus || "", laborLines: detail?.laborLines ?? [] };
    }),
    timeOff: board.timeOff.filter((off) => off.date === board.date),
    scheduleRequests: (await loadScheduleRequests(db, "open")).map(({ id, text, submitter, source, status, createdAt }) => ({ id, text, submitter, source, status, createdAt })),
    unmatchedScans: botUnmatchedScans(board.unmatchedScans ?? []),
  });
}

/** POST { action: move | resize | add-block | add-ro | add-time-off | set-percent, ...; by?: "who asked in Teams" } */
export async function POST(request: Request) {
  const denied = await authorize(request);
  if (denied) return denied;
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  if (IDENTIFIX_BOT_ACTIONS.includes(String(body.action))) return identifixBotAction(body, `Teams bot${body.by ? ` (${String(body.by).slice(0, 60)})` : ""}`);
  if (String(body.action) === "list-suggestions") {
    const db = await techBoardDb();
    await initializeTechBoard(db);
    // v1.6.44: archived suggestions are left out unless {"includeArchived":true}.
    const suggestions = await loadSuggestions(db, undefined, body.includeArchived === true);
    return Response.json({ ok: true, suggestions: suggestions.map((item) => ({ id: item.id, who: item.submitter, when: item.createdAt, text: item.text, status: item.status, reply: item.reply })) });
  }
  if (String(body.action) === "archive-suggestion") {
    // v1.6.44: {"action":"archive-suggestion","id":14} hides it; add "archived":false to bring it back (as Done). Keeps the reply, no Teams message.
    const value = suggestionArchive(body);
    if ("error" in value) return Response.json({ error: value.error }, { status: 400 });
    const db = await techBoardDb();
    await initializeTechBoard(db);
    const current = (await loadSuggestions(db, undefined, true)).find((item) => item.id === value.id);
    if (!current) return Response.json({ error: "Suggestion not found" }, { status: 404 });
    await db.prepare(`UPDATE board_suggestions SET status = ?, updated_at = ? WHERE id = ?`).bind(value.status, new Date().toISOString(), value.id).run();
    return Response.json({ ok: true, suggestion: { id: value.id, who: current.submitter, when: current.createdAt, text: current.text, status: value.status, reply: current.reply } });
  }
  if (String(body.action) === "set-suggestion") {
    const value = suggestionUpdate(body);
    if ("error" in value) return Response.json({ error: value.error }, { status: 400 });
    const db = await techBoardDb();
    await initializeTechBoard(db);
    const now = new Date().toISOString();
    const current = (await loadSuggestions(db, undefined, true)).find((item) => item.id === value.id);
    if (!current) return Response.json({ error: "Suggestion not found" }, { status: 404 });
    await db.prepare(`UPDATE board_suggestions SET status = ?, reply = ?, updated_at = ? WHERE id = ?`).bind(value.status, value.reply, now, value.id).run();
    await sendInstant(db, await recordSuggestionEvent(db as never, { change: "update", id: value.id, submitter: current.submitter, source: current.source, text: current.text, status: value.status, reply: value.reply, now }).catch(() => null));
    return Response.json({ ok: true, suggestion: { id: value.id, who: current.submitter, when: current.createdAt, text: current.text, status: value.status, reply: value.reply } });
  }
  if (String(body.action) === "due-starts") {
    const windowMinutes = clampWindowMinutes(body.windowMinutes);
    if (windowMinutes === null) return Response.json({ error: "windowMinutes must be an integer from 1 to 120" }, { status: 400 });
    const db = await techBoardDb();
    await initializeTechBoard(db);
    const now = new Date();
    const clock = shopClock(now);
    const [jobs, updates, techs, pinged] = await Promise.all([loadJobs(db), loadLatestUpdates(db), loadTechs(db), loadStartPings(db, clock.date)]);
    const progress = Object.fromEntries(updates.map((update) => [update.ro, { percent: update.percentComplete, done: update.kind === "Done" || update.kind === "Diag Done" }]));
    const due = dueStartBlocks({ now, windowMinutes, jobs, techs, progress, pinged });
    return Response.json({ ok: true, ...due });
  }
  if (String(body.action) === "mark-start-pinged") {
    const ids = Array.isArray(body.ids) ? body.ids.map((id) => String(id)).filter(Boolean).slice(0, 100) : null;
    if (!ids) return Response.json({ error: "mark-start-pinged needs ids" }, { status: 400 });
    const db = await techBoardDb();
    await initializeTechBoard(db);
    const now = new Date();
    const clock = shopClock(now);
    if (clock.weekend) return Response.json({ ok: true, weekend: true, marked: [], missing: [] });
    const { marked, missing } = marksForIds(await loadJobs(db), ids, clock.date);
    await saveStartPings(db, marked, now.toISOString());
    return Response.json({ ok: true, weekend: false, marked: marked.map((row) => ({ id: row.ro, startMinute: row.startMinute, laneDate: row.laneDate })), missing });
  }
  if (String(body.action) === "list-schedule-requests") {
    const db = await techBoardDb();
    await initializeTechBoard(db);
    const requests = await loadScheduleRequests(db, body.includeDone === true ? "inbox" : "open");
    return Response.json({ ok: true, requests });
  }
  const mapped = botToBoardAction(body);
  if ("error" in mapped) return Response.json({ error: mapped.error }, { status: 400 });
  // No date given → today (first shop day, Central).
  const today = shopDays(chicagoDate(new Date()), 1)[0];
  if ("laneDate" in mapped && !mapped.laneDate) mapped.laneDate = today;
  if (mapped.action === "timeoff-save" && !mapped.date) mapped.date = today;
  const db = await techBoardDb();
  await initializeTechBoard(db);
  const actor = `Teams bot${body.by ? ` (${String(body.by).slice(0, 60)})` : ""}`;
  const response = await boardAction(db, mapped as Record<string, unknown> & { action?: string }, actor, "teams-bot");
  if (!response.ok) return response;
  const data = await response.json() as Record<string, unknown>;
  return Response.json({ ok: true, notice: data.notice || "", date: data.date, ...(data.scheduleRequest ? { scheduleRequest: data.scheduleRequest } : {}) });
}
