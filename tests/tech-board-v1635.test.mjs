// v1.6.35: 6–7 AM scrolls, tech headers stick, and the bot can list start-time pings without posting to Teams.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { dueStartBlocks, marksForIds } from "../app/tech-board/start-pings.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const techs = [{ initials: "SW", name: "Stacy Williams", dayStartMinute: 480 }, { initials: "BC", name: "Beau Corley", dayStartMinute: 480 }];
const job = (ro, extra = {}) => ({
  ro, roNumber: extra.roNumber || ro, vehicle: extra.vehicle || "2014 Tacoma", jobName: extra.jobName || "Diagnostic Test",
  label: extra.label || "Part Arrived", tech: extra.tech || "SW", laneDate: extra.laneDate || "2026-12-01",
  startMinute: extra.startMinute ?? 90, status: extra.status || "part-arrived", startedAt: extra.startedAt ?? null,
  hidden: extra.hidden || false, custom: extra.custom || false, apptKey: extra.apptKey ?? null,
});
const now = new Date("2026-12-01T15:33:00.000Z"); // 9:33 AM Chicago, Tuesday

test("build is v1.6.35 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[5-9]|[4-9]\d)$/);
});

test("the 6–7 AM row scrolls and tech headers stay pinned on both schedules", () => {
  const css = src("../app/globals.css");
  const panel = src("../app/tech-board/TechBoardPanel.tsx");
  assert.match(css, /\.tb-front\.tb-front-office \{[^}]*max-height: 168px;[^}]*overflow-y: auto/s);
  assert.match(css, /\.tb-col-head \{[^}]*position: sticky/s);
  assert.match(panel, /data-testid="front-office-count"/);
  assert.match(panel, /"front-office-scroll"/);
  assert.match(panel, /Unassigned/);
  assert.match(src("../app/tech-board/TechPage.tsx"), /TechBoardPanel mode="tech"/);
});

test("due-starts returns only fresh weekday work starts inside the window", () => {
  const jobs = [
    job("38792-J1", { roNumber: "38792", startMinute: 90 }),
    job("too-early", { startMinute: 80, jobName: "Early" }),
    job("future", { startMinute: 100, jobName: "Later" }),
    job("started", { startMinute: 91, startedAt: "2026-12-01T15:00:00.000Z", jobName: "Started" }),
    job("percent", { startMinute: 92, jobName: "Partial" }),
    job("done", { startMinute: 92, jobName: "Finished" }),
    job("parts", { startMinute: 90, label: "Waiting on Parts", jobName: "Parts" }),
    job("yellow", { startMinute: 90, apptKey: "Y|1", jobName: "Coming" }),
    job("front", { startMinute: -120, status: "front-office", jobName: "Diag" }),
    job("pool", { tech: "UN", startMinute: 90, jobName: "Unassigned" }),
  ];
  const progress = { percent: { percent: 25, done: false }, done: { percent: 100, done: true } };
  const due = dueStartBlocks({ now, windowMinutes: 5, jobs, techs, progress, pinged: [] });
  assert.equal(due.weekend, false);
  assert.equal(due.date, "2026-12-01");
  assert.deepEqual(due.blocks.map((block) => block.id), ["38792-J1"]);
  assert.deepEqual(due.blocks[0], {
    id: "38792-J1", ro: "38792", vehicle: "2014 Tacoma", jobName: "Diagnostic Test",
    tech: "SW", techName: "Stacy Williams", start: "9:30 AM", startMinute: 90, status: "part-arrived", percent: null,
  });
  const pinged = dueStartBlocks({ now, windowMinutes: 5, jobs, techs, progress, pinged: [{ ro: "38792-J1", laneDate: "2026-12-01", startMinute: 90 }] });
  assert.deepEqual(pinged.blocks, []);
  const moved = { ...jobs[0], startMinute: 93 };
  const again = dueStartBlocks({ now, windowMinutes: 5, jobs: [moved], techs, progress, pinged: [{ ro: "38792-J1", laneDate: "2026-12-01", startMinute: 90 }] });
  assert.equal(again.blocks[0].start, "9:33 AM");
  const saturday = dueStartBlocks({ now: new Date("2026-12-05T15:33:00.000Z"), windowMinutes: 5, jobs, techs, progress, pinged: [] });
  assert.equal(saturday.weekend, true);
  assert.deepEqual(saturday.blocks, []);
});

test("mark-start-pinged records the current start and ignores an unknown block", () => {
  const jobs = [job("38792-J1", { startMinute: 93 })];
  const first = marksForIds(jobs, ["38792-J1", "missing"], "2026-12-01");
  assert.deepEqual(first.marked, [{ ro: "38792-J1", laneDate: "2026-12-01", startMinute: 93 }]);
  assert.deepEqual(first.missing, ["missing"]);
  const route = src("../app/api/tech-board/bot/route.ts");
  assert.match(route, /=== "due-starts"/);
  assert.match(route, /=== "mark-start-pinged"/);
  assert.equal(src("../app/tech-board/start-pings.ts").includes("sendInstant"), false);
  assert.equal(src("../app/tech-board/start-pings.ts").includes("teams"), false);
});
