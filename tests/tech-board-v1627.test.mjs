// v1.6.27: shared shop login sees the whole schedule and cannot change it. Home screen opens the PIN page.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { techScheduleFrom } from "../app/tech-board/tech-schedule.ts";
import {
  SHARED_TECH_USERNAME, TECH_SCHEDULE_PIN_ENV, createTechCookie, isSharedTechUsername, isStandaloneLaunch,
  readTechSession, schedulePinFrom, sharedTechVersion, techWriteAllowed,
} from "../app/lib/tech-session.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const secret = "test-secret";
const cookieOf = (setCookie) => setCookie.split(";")[0];

test("build is v1.6.27", () => {
  assert.match(APP_VERSION, /^v1\.6\.(2[7-9]|[3-9]\d)$/);
});

test("the shop username is tech and the PIN comes only from the named Worker secret", () => {
  assert.equal(SHARED_TECH_USERNAME, "tech");
  assert.equal(TECH_SCHEDULE_PIN_ENV, "TECH_SCHEDULE_PIN");
  assert.equal(isSharedTechUsername(" Tech "), true);
  assert.equal(isSharedTechUsername("MC"), false);
  assert.equal(schedulePinFrom({}), "");
  assert.equal(schedulePinFrom({ TECH_SCHEDULE_PIN: "12" }), "");
  assert.equal(schedulePinFrom({ TECH_SCHEDULE_PIN: " 1357 " }), "1357");
  for (const file of ["../app/api/tech/route.ts", "../app/lib/tech-session.ts", "../README.md"]) {
    assert.doesNotMatch(src(file), /TECH_SCHEDULE_PIN\s*=\s*["']\d/, file);
  }
});

test("rotating the shop PIN changes the session tag and the tag is not the PIN", async () => {
  const first = await sharedTechVersion("1357");
  const second = await sharedTechVersion("2468");
  assert.notEqual(first, second);
  assert.notEqual(first, "1357");
  assert.equal(first.length, 16);
});

test("a shared session round-trips as shared; a personal session stays personal", async () => {
  const sharedHeader = await createTechCookie(secret, "tech", "abc", Date.now(), "shared");
  assert.match(sharedHeader, /SameSite=Lax/);
  const shared = cookieOf(sharedHeader);
  assert.deepEqual(await readTechSession(shared, secret), { initials: "tech", version: "abc", role: "shared" });
  const personal = cookieOf(await createTechCookie(secret, "MC", "v1"));
  assert.deepEqual(await readTechSession(personal, secret), { initials: "MC", version: "v1" });
});

test("shop login cannot write the schedule; a personal PIN can still update their own job", () => {
  for (const action of ["move", "resize", "edit", "delete", "unpin", "add-custom", "add-ro", "timeoff", "timeoff-save", "pool-request", "pool-decide", "recompute", "pin-set", "checkin-set", "update", "suggest"]) {
    assert.equal(techWriteAllowed(action, "shared"), false, action);
  }
  assert.equal(techWriteAllowed("bayscan-scan-request", "shared"), true);
  assert.equal(techWriteAllowed("login", "shared"), true);
  assert.equal(techWriteAllowed("update", "personal"), true);
  assert.equal(techWriteAllowed("suggest", "personal"), true);
  assert.equal(techWriteAllowed("bayscan-scan-request", "personal"), true);
  assert.equal(techWriteAllowed("timeoff", "personal"), false);
  assert.equal(techWriteAllowed("pool-request", "personal"), false);
  assert.equal(techWriteAllowed("move", "personal"), false);
});

test("the tech schedule keeps the board and drops writer tools", () => {
  const full = {
    today: "2026-11-30", days: ["2026-11-30"], date: "2026-11-30", techs: [{ initials: "MC" }],
    jobs: [{ ro: "1", tech: "MC" }, { ro: "2", tech: "UN", needsPlacing: "full" }],
    updates: [], timeOff: [{ initials: "SW" }], unassigned: "UN", lunch: { start: 240, end: 300 }, version: "v1.6.27",
    scheduleRequests: [{ id: 1 }], unmatchedScans: [{ id: 9 }], pinsSet: ["MC"], syncedRos: [{ ro: "1" }], suggestions: [{ id: 3 }],
  };
  const schedule = techScheduleFrom(full);
  assert.deepEqual(schedule.jobs.map((job) => job.ro), ["1", "2"]);
  assert.equal(schedule.unassigned, "UN");
  assert.equal(schedule.timeOff.length, 1);
  assert.equal("scheduleRequests" in schedule, false);
  assert.equal("unmatchedScans" in schedule, false);
  assert.equal("pinsSet" in schedule, false);
  assert.equal("syncedRos" in schedule, false);
});

test("home-screen launch is detected, and the installed app opens the PIN screen", () => {
  assert.equal(isStandaloneLaunch(true, ""), true);
  assert.equal(isStandaloneLaunch(false, "standalone"), true);
  assert.equal(isStandaloneLaunch(false, "fullscreen"), true);
  assert.equal(isStandaloneLaunch(false, "browser"), false);
  const manifest = src("../app/manifest.ts");
  assert.match(manifest, /start_url:\s*"\/tech"/);
  assert.match(manifest, /scope:\s*"\/"/);
  assert.match(manifest, /display:\s*"standalone"/);
  const layout = src("../app/layout.tsx");
  assert.match(layout, /location\.replace\("\/tech"\)/);
  assert.match(layout, /display-mode: standalone/);
  assert.match(layout, /navigator\.standalone/);
  const sw = src("../public/sw.js");
  assert.match(sw, /delta-auto-shell-v2/);
  assert.match(sw, /"\/tech"/);
  assert.doesNotMatch(sw, /cache\.put\("\/"/);
  assert.match(sw, /cache\.match\(url\.pathname\)/);
  assert.match(src("../app/page.tsx"), /location\.replace\("\/tech"\)/);
  assert.match(src("../app/pwa-setup.tsx"), /pathname === "\/tech"/);
});

test("the tech API refuses schedule writes and the PIN page shows the whole board", () => {
  const route = src("../app/api/tech/route.ts");
  assert.match(route, /techWriteAllowed\(body\.action, who\.role\)/);
  assert.match(route, /status: 403/);
  assert.match(route, /techScheduleFrom\(await boardPayload/);
  assert.match(route, /role: "shared"/);
  assert.doesNotMatch(route, /action === "move"/);
  assert.doesNotMatch(route, /schedule-request|board_schedule_requests|unmatchedScans/);
  assert.match(route, /!job\.hidden && !hiddenFromTech\(job\)/);
  assert.match(route, /item\.tech === initials\)/);
  const page = src("../app/tech-board/TechPage.tsx");
  assert.match(page, /mode="tech"/);
  assert.match(page, /SHARED_TECH_USERNAME/);
  assert.doesNotMatch(page, /ScheduleRequestBox|schedule-request|"move"|"resize"|add-custom|pin-set|add-ro/);
  const panel = src("../app/tech-board/TechBoardPanel.tsx");
  assert.match(panel, /draggable=\{!techView\}/);
  assert.match(panel, /data-testid="tech-schedule-lists"/);
  assert.match(panel, /Needs placing/);
  assert.match(panel, /ScheduleRequestBox/);
  assert.equal((panel.match(/data-testid="bayscan-board-button"/g) || []).length, 1);
});
