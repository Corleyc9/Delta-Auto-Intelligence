import { checkinRo } from "@/app/tech-board/dtc";
import { headers } from "next/headers";
import { runtimeEnv } from "@/app/lib/runtime";
import { APP_VERSION } from "@/app/lib/version";
import {
  SHARED_TECH_USERNAME, clearTechCookie, createTechCookie, hashPin, isSharedTechUsername, readTechSession,
  schedulePinFrom, sessionSecretFrom, sharedPinMatches, sharedTechVersion, storedShopPin, techWriteAllowed, timingSafeEqual, validPin,
} from "@/app/lib/tech-session";
import { UNASSIGNED, chicagoDate, hiddenFromTech, shopDays } from "@/app/tech-board/scheduler";
import { newSuggestion } from "@/app/tech-board/suggestions";
import { addSuggestion, loadSuggestions } from "@/app/tech-board/store";
import { recordSuggestionEvent, recordUpdateEvent } from "@/app/tech-board/events";
import { sendInstant } from "@/app/tech-board/teams-notify";
import { applyRipple, boardPayload } from "@/app/tech-board/actions";
import { techScheduleFrom } from "@/app/tech-board/tech-schedule";
import { boardScanRequest, type ScanRequestView } from "@/app/tech-board/bayscan";
import { createScanRequest, loadScanRequestViews } from "@/app/tech-board/bayscan-request";
import { loadIdentifixRequests, loadCheckins, initializeTechBoard, loadJobs, loadLatestUpdates, loadPoolRequests, loadTechs, loadTimeOff, pinRow, recomputeTechBoard, techBoardDb } from "@/app/tech-board/store";

// /tech API: a personal PIN updates only that tech's own jobs. The shared shop login (username tech,
// Worker secret TECH_SCHEDULE_PIN) can see the whole schedule and cannot change it.
// Board-only (D1). Nothing is ever written to Tekmetric.

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

type TechWho = { initials: string; role: "personal" | "shared" };

async function shopPin() {
  return schedulePinFrom(await runtimeEnv().catch(() => ({})) as Record<string, unknown>);
}

/** Personal visits slide the 30-day cookie. Shared shop sessions keep the shorter cookie from sign-in. */
async function personalCookie(db: Awaited<ReturnType<typeof techBoardDb>>, who: TechWho) {
  if (who.role !== "personal") return null;
  const secret = sessionSecretFrom(await runtimeEnv().catch(() => ({})));
  const row = await pinRow(db, who.initials);
  if (!secret || !row) return null;
  return createTechCookie(secret, who.initials, String(row.updated_at), Date.now(), "personal");
}

async function session(db: Awaited<ReturnType<typeof techBoardDb>>): Promise<TechWho | null> {
  const secret = sessionSecretFrom(await runtimeEnv().catch(() => ({})));
  const current = await readTechSession((await headers()).get("cookie"), secret);
  if (!current) return null;
  if (current.role === "shared") {
    const pin = await shopPin();
    if (pin && (await sharedTechVersion(pin)) === current.version) return { initials: SHARED_TECH_USERNAME, role: "shared" };
    const row = await pinRow(db, SHARED_TECH_USERNAME);
    if (storedShopPin(row) && String(row?.updated_at) === current.version) return { initials: SHARED_TECH_USERNAME, role: "shared" };
    return null;
  }
  const row = await pinRow(db, current.initials);
  // A changed or cleared PIN invalidates older sessions.
  return row && String(row.updated_at) === current.version ? { initials: current.initials, role: "personal" } : null;
}

async function techPayload(db: Awaited<ReturnType<typeof techBoardDb>>, initials: string, role: TechWho["role"] = "personal") {
  const today = shopDays(chicagoDate(new Date()), 1)[0];
  const [techs, jobs, updates, timeOff, requests] = await Promise.all([loadTechs(db), loadJobs(db), loadLatestUpdates(db), loadTimeOff(db), loadPoolRequests(db, true)]);
  const tech = techs.find((item) => item.initials === initials);
  const visible = jobs.filter((job) => !job.hidden && !hiddenFromTech(job)); // v1.6.14: no front office on /tech
  const mine = visible.filter((job) => job.tech === initials && job.laneDate === today).sort((a, b) => a.startMinute - b.startMinute);
  const pool = visible.filter((job) => !job.custom && job.tech === UNASSIGNED).map((job) => ({
    ro: job.ro, roNumber: job.roNumber, jobName: job.jobName, customer: job.customer, vehicle: job.vehicle, label: job.label, hours: job.laborGuideHours, durationMinutes: job.durationMinutes }));
  const ros = new Set([...mine.map((job) => job.ro), ...pool.map((job) => job.ro)]);
  // v1.6.15: DTC → Identifix + check-in scan are off for techs unless the Worker var IDENTIFIX_FOR_TECHS = "1".
  const env = await runtimeEnv().catch(() => ({} as Record<string, unknown>)) as Record<string, unknown>;
  const identifix = String(env.IDENTIFIX_FOR_TECHS ?? "") === "1";
  const myRos = new Set(mine.map((job) => checkinRo(job)));
  const checkins = identifix ? (await loadCheckins(db)).filter((item) => myRos.has(item.ro)) : [];
  // v1.6.17: Identifix results panel hidden from techs unless the Worker var IDENTIFIX_RESULTS_FOR_TECHS = "1".
  const identifixResults = String(env.IDENTIFIX_RESULTS_FOR_TECHS ?? "") === "1";
  const identifixRequests = identifixResults ? (await loadIdentifixRequests(db)).filter((item) => item.status === "done" && myRos.has(item.ro)) : [];
  return {
    features: { identifix, identifixResults }, checkins, identifixRequests,
    version: APP_VERSION, today, tech: tech ? { initials: tech.initials, name: tech.name, dayStartMinute: tech.dayStartMinute } : { initials, name: initials, dayStartMinute: 480 },
    jobs: mine, pool, updates: updates.filter((update) => ros.has(update.ro)),
    timeOff: timeOff.filter((off) => off.initials === initials),
    suggestions: await loadSuggestions(db, initials),
    requests: requests.filter((request) => request.tech === initials).map((request) => ({ id: request.id, ro: request.ro, status: request.status, createdAt: request.createdAt })),
    scanRequest: boardScanRequest(await loadScanRequestViews(db as never, new Date().toISOString())) as ScanRequestView | null,
    role, readOnly: true, schedule: techScheduleFrom(await boardPayload(db)),
  };
}

export async function GET() {
  const db = await techBoardDb();
  await initializeTechBoard(db);
  const who = await session(db);
  if (!who) {
    const techs = await loadTechs(db);
    return Response.json({
      signedIn: false, version: APP_VERSION, sharedUsername: SHARED_TECH_USERNAME, scheduleLogin: Boolean(await shopPin()) || storedShopPin(await pinRow(db, SHARED_TECH_USERNAME)),
      techs: techs.filter((tech) => tech.active).map((tech) => ({ initials: tech.initials, name: tech.name })),
    });
  }
  const payload = { signedIn: true, ...(await techPayload(db, who.initials, who.role)) };
  const cookie = await personalCookie(db, who);
  return Response.json(payload, cookie ? { headers: { "Set-Cookie": cookie } } : undefined);
}

export async function POST(request: Request) {
  const db = await techBoardDb();
  await initializeTechBoard(db);
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const now = new Date();
  if (body.action === "login") {
    const initials = String(body.username || body.initials || "").trim();
    if (isSharedTechUsername(initials)) {
      const envPin = await shopPin();
      const row = await pinRow(db, SHARED_TECH_USERNAME);
      if (!envPin && !storedShopPin(row)) return Response.json({ error: "Shop schedule sign-in is not set up yet." }, { status: 503 });
      if (row?.locked_until && Date.parse(String(row.locked_until)) > now.getTime()) {
        return Response.json({ error: "Too many tries. Wait 15 minutes or ask a writer." }, { status: 429 });
      }
      const matched = await sharedPinMatches(String(body.pin || ""), row, envPin);
      if (!matched) {
        const fails = Number(row?.failed_attempts || 0) + 1;
        const locked = fails >= MAX_FAILS ? new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString() : null;
        if (storedShopPin(row)) {
          await db.prepare(`UPDATE tech_pins SET failed_attempts = ?, locked_until = ? WHERE initials = ?`)
            .bind(fails >= MAX_FAILS ? 0 : fails, locked, SHARED_TECH_USERNAME).run();
        } else {
          await db.prepare(`INSERT INTO tech_pins (initials, salt, pin_hash, iterations, failed_attempts, locked_until, updated_at)
            VALUES (?, 'env', 'env', 0, ?, ?, ?) ON CONFLICT(initials) DO UPDATE SET failed_attempts = excluded.failed_attempts,
            locked_until = excluded.locked_until`).bind(SHARED_TECH_USERNAME, fails >= MAX_FAILS ? 0 : fails, locked, now.toISOString()).run();
        }
        return Response.json({ error: "Wrong PIN" }, { status: 401 });
      }
      await db.prepare(`UPDATE tech_pins SET failed_attempts = 0, locked_until = NULL WHERE initials = ?`).bind(SHARED_TECH_USERNAME).run();
      const secret = sessionSecretFrom(await runtimeEnv().catch(() => ({})));
      if (!secret) return Response.json({ error: "Sign-in is not configured" }, { status: 500 });
      const version = matched === "env" ? await sharedTechVersion(envPin) : String(row?.updated_at || "");
      return Response.json({ signedIn: true, ...(await techPayload(db, SHARED_TECH_USERNAME, "shared")) },
        { headers: { "Set-Cookie": await createTechCookie(secret, SHARED_TECH_USERNAME, version, Date.now(), "shared") } });
    }
    const row = await pinRow(db, initials);
    if (!row) return Response.json({ error: "No PIN is set for this tech yet. Ask a writer." }, { status: 401 });
    if (row.locked_until && Date.parse(String(row.locked_until)) > now.getTime()) {
      return Response.json({ error: "Too many tries. Wait 15 minutes or ask a writer." }, { status: 429 });
    }
    const ok = validPin(body.pin) && timingSafeEqual(await hashPin(String(body.pin), String(row.salt), Number(row.iterations)), String(row.pin_hash));
    if (!ok) {
      const fails = Number(row.failed_attempts || 0) + 1;
      await db.prepare(`UPDATE tech_pins SET failed_attempts = ?, locked_until = ? WHERE initials = ?`)
        .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString() : null, initials).run();
      return Response.json({ error: "Wrong PIN" }, { status: 401 });
    }
    await db.prepare(`UPDATE tech_pins SET failed_attempts = 0, locked_until = NULL WHERE initials = ?`).bind(initials).run();
    const secret = sessionSecretFrom(await runtimeEnv().catch(() => ({})));
    if (!secret) return Response.json({ error: "Sign-in is not configured" }, { status: 500 });
    return Response.json({ signedIn: true, ...(await techPayload(db, initials, "personal")) },
      { headers: { "Set-Cookie": await createTechCookie(secret, initials, String(row.updated_at)) } });
  }
  if (body.action === "logout") return Response.json({ signedIn: false }, { headers: { "Set-Cookie": clearTechCookie() } });

  const who = await session(db);
  if (!who) return Response.json({ error: "Sign in with your PIN" }, { status: 401 });
  if (!techWriteAllowed(body.action, who.role)) return Response.json({ error: "The shop schedule is view only." }, { status: 403 });
  const initials = who.initials;
  const stamp = now.toISOString();
  const jobs = await loadJobs(db);
  if (body.action === "update") {
    // Only the tech's own jobs.
    const job = jobs.find((item) => item.ro === String(body.ro) && item.tech === initials && !hiddenFromTech(item));
    if (!job) return Response.json({ error: "Not your job" }, { status: 403 });
    const kinds = ["note", "Need parts", "Wrong part", "Need help", "Waiting approval", "Found more work", "Found an issue, attempting to fix", "Done", "Diag Done"];
    const pct = body.percentComplete === null || body.percentComplete === undefined || String(body.percentComplete) === "" ? null
      : Math.max(0, Math.min(100, Number(body.percentComplete) || 0));
    await db.prepare(`INSERT INTO board_job_updates (ro, kind, percent_complete, comment, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(job.ro, kinds.includes(String(body.kind)) ? String(body.kind) : "note", pct, String(body.comment || "").slice(0, 2000), `Tech ${initials}`, stamp).run();
    // v1.6.12: same ticket controls as the writer card — tech estimate (h) on the tech's own job only.
    if (body.techEstimateHours !== undefined) {
      const est = body.techEstimateHours === null || String(body.techEstimateHours) === "" ? null
        : Math.max(0, Math.min(40, Number(body.techEstimateHours) || 0)) || null;
      await db.prepare(`UPDATE board_jobs SET tech_estimate_hours = ?, updated_at = ? WHERE ro = ? AND tech = ?`).bind(est, stamp, job.ro, initials).run();
    }
    const techName = (await loadTechs(db)).find((tech) => tech.initials === initials)?.name || initials;
    await sendInstant(db, await recordUpdateEvent(db as never, { job, techName, kind: kinds.includes(String(body.kind)) ? String(body.kind) : "note", percent: pct,
      comment: String(body.comment || ""), source: "tech", now: stamp }).catch(() => null)).catch(() => undefined);
  } else if (body.action === "suggest") {
    // Submitter always comes from the PIN session; a typed name is ignored.
    const value = newSuggestion(body, { tech: initials });
    if ("error" in value) return Response.json({ error: value.error }, { status: 400 });
    const sid = await addSuggestion(db, value, stamp);
    await sendInstant(db, await recordSuggestionEvent(db as never, { change: "new", id: sid, submitter: (await loadTechs(db)).find((tech) => tech.initials === initials)?.name || initials, source: "tech", text: value.text, now: stamp }).catch(() => null));
  } else if (body.action === "bayscan-scan-request") {
    // Same no-RO Bay Scan as the Tech Board button. A PIN session cannot open the board, so the button lives here too.
    // No RO is attached. One active request at a time. Does not create an RO.
    const saved = await createScanRequest(db as never, { ro: "", requestedBy: `Tech ${initials}` }, stamp);
    if ("error" in saved) return Response.json({ error: saved.error }, { status: saved.status });
  } else {
    return Response.json({ error: "The shop schedule is view only." }, { status: 403 });
  }
  if (body.action === "update") {
    await recomputeTechBoard(db);
    // v1.6.16: the tech's own %/estimate changed their block's length — push their own later blocks (their day only).
    const own = (await loadJobs(db)).find((item) => item.ro === String(body.ro) && item.tech === initials);
    if (own && await applyRipple(db, own.ro, stamp)) await recomputeTechBoard(db);
  }
  const payload = { signedIn: true, ...(await techPayload(db, initials, who.role)) };
  const cookie = await personalCookie(db, who);
  return Response.json(payload, cookie ? { headers: { "Set-Cookie": cookie } } : undefined);
}
