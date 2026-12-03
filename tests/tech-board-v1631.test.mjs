// v1.6.31: the schedule follows each job's Tekmetric Tech Board tech. Writer pins are flagged, not moved.
import assert from "node:assert/strict";
import test from "node:test";
import { schedule, isBlocked, expandJobs, isLockedJob } from "../app/tech-board/scheduler.ts";
import { normalizeJobs } from "../app/tech-board/ro-jobs.ts";
import { APP_VERSION } from "../app/lib/version.ts";

const techs = [["SW", "Stacy Williams"], ["MB", "Mario Butler"], ["MC", "Mike Cook"], ["AN", "Andrew Nelson"], ["BC", "Beau Corley"]]
  .map(([initials, name], i) => ({ initials, name, active: true, sortOrder: i, dailyHours: 8, dayMinutes: 480, diagBlockMinutes: 120 }));
const roster = techs.map(({ initials, name }) => ({ initials, name }));
const today = "2026-11-30";
const opts = { today, now: "2026-11-30T15:00:00.000Z", keepToday: true, approvedOnly: true, autoPlace: true };

const order = (roNumber, label, jobs) => ({
  roNumber, label, section: "work-in-progress", vehicle: "Truck", customer: "Pat", assignedInitials: [], ageDays: 2, soldHours: 1,
  jobs: normalizeJobs(jobs, roster),
});
const row = (ro, tech, extra = {}) => ({
  ro, roNumber: String(ro).replace(/-J\d+$/, ""), tech, laneDate: today, position: 0, startMinute: 90,
  pinned: false, placedBy: "auto", techEstimateHours: null, startedAt: null, autoPlaced: true, durationMinutes: 60, ...extra,
});
const onTech = (board, roNumber, tech) => board.filter((job) => job.roNumber === roNumber && job.tech === tech && !job.custom && job.status !== "front-office");

test("build is v1.6.31 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[1-9]|[4-9]\d)$/);
});

test("keepToday does not keep a block when the Tekmetric tech changed", () => {
  const source = [order("38792", "In Progress", [{ jobId: "1", name: "Rotate & Balance Tires", technician: "Mario Butler", hours: 1, authorized: true }])];
  const board = schedule(source, [row("38792", "SW")], techs, opts);
  const job = board.find((item) => item.ro === "38792");
  assert.equal(job.tech, "MB");
  assert.equal(onTech(board, "38792", "SW").length, 0);
});

test("keepToday does not keep an unassigned job on a tech", () => {
  const source = [order("38763", "Tech Finished", [{ jobId: "1", name: "Spark plug / Timesert", technician: null, hours: 2, authorized: true }])];
  const board = schedule(source, [row("38763", "BC", { startMinute: 360 })], techs, opts);
  const jobs = board.filter((item) => item.roNumber === "38763" && !item.custom);
  assert.ok(jobs.length >= 1);
  assert.ok(jobs.every((item) => item.tech === "UN"), "back in the pool");
  assert.equal(onTech(board, "38763", "BC").length, 0);
});

test("a writer-pinned wrong-tech block stays and is flagged", () => {
  const source = [order("38792", "In Progress", [{ jobId: "1", name: "Rotate & Balance Tires", technician: "Mario Butler", hours: 1, authorized: true }])];
  const pinned = row("38792", "SW", { pinned: true, placedBy: "writer", autoPlaced: false, startMinute: 120 });
  const board = schedule(source, [pinned], techs, opts);
  const job = board.find((item) => item.ro === "38792");
  assert.equal(job.tech, "SW");
  assert.equal(job.startMinute, 120);
  assert.equal(job.techMismatch, "Tekmetric: MB");
  const custom = row("C-38609", "SW", { custom: true, pinned: true, placedBy: "writer", linkedRo: "38792", title: "Rotate & Balance Tires", autoPlaced: false });
  const withCustom = schedule(source, [custom], techs, opts);
  const block = withCustom.find((item) => item.ro === "C-38609");
  assert.equal(block.tech, "SW");
  assert.equal(block.techMismatch, "Tekmetric: MB");
  assert.equal(withCustom.filter((item) => !item.custom && item.roNumber === "38792").length, 0, "custom stand-in is the only block");
});

test("one SW appointment does not place Mario's job on Stacy", () => {
  const source = [order("38792", "Work Not Started", [
    { jobId: "1", name: "Diagnostic Test", technician: "Stacy Williams", hours: 1, authorized: true, order: 1 },
    { jobId: "2", name: "Rotate & Balance Tires", technician: "Mario Butler", hours: 1, authorized: true, order: 2 },
  ])];
  const appt = { id: "a", ro: "38792", tech: "SW", date: today, startMinute: 90, endMinute: 150, key: "Y|a|u|90|150|SW", yellow: true };
  const board = schedule(source, [row("38792-J2", "SW")], techs, { ...opts, tekSchedule: [appt] });
  const diag = board.find((item) => item.ro === "38792-J1");
  const rotate = board.find((item) => item.ro === "38792-J2");
  assert.equal(diag.tech, "SW");
  assert.equal(diag.startMinute, 90, "yellow appointment stays at its time");
  assert.ok(isLockedJob(diag));
  assert.equal(rotate.tech, "MB");
  assert.notEqual(rotate.tech, "SW");
});

test("Waiting 4 approval on an approved assigned job is placed on that tech", () => {
  assert.equal(isBlocked("Waiting 4 approval"), false);
  assert.equal(isBlocked("Waiting for approval"), false);
  assert.equal(isBlocked("Waiting on Parts"), true);
  assert.equal(isBlocked("Waiting/Cust. or Unit"), true);
  const source = [order("38786", "Waiting 4 approval", [{ jobId: "1", name: "Suspension Shake-Down", technician: "Mike Cook", hours: 1, authorized: true }])];
  const board = schedule(source, [], techs, opts);
  const job = board.find((item) => item.roNumber === "38786" && item.status !== "front-office");
  assert.equal(job.tech, "MC");
  assert.ok(job.startMinute >= 0);
});

test("Needs Diag with a non-diag job name is not dropped", () => {
  const source = [order("38804", "Needs Diag", [{ jobId: "1", name: "Coolant Pressure Test", technician: "Andrew Nelson", hours: 1, authorized: true }])];
  const units = expandJobs(source, true);
  assert.equal(units.length, 1);
  assert.equal(units[0].diagJob, true);
  const job = schedule(source, [], techs, opts).find((item) => item.roNumber === "38804" && item.status !== "front-office");
  assert.equal(job.tech, "AN");
});

test("waiting-on-parts stays off a tech's grid", () => {
  const assigned = order("38796", "Waiting on Parts", [{ jobId: "1", name: "Heater valve", technician: "Stacy Williams", hours: 1, authorized: true }]);
  const unassigned = order("38718", "Waiting on Parts", [{ jobId: "1", name: "Heater valve + cabin filter", technician: null, hours: 1, authorized: true }]);
  const board = schedule([assigned, unassigned], [row("38796", "SW"), row("38718", "SW", { startMinute: 300 })], techs, opts);
  assert.equal(board.filter((item) => item.roNumber === "38796").length, 0, "assigned waiting-on-parts stays off the board");
  const pool = board.filter((item) => item.roNumber === "38718");
  assert.ok(pool.every((item) => item.tech === "UN"));
  assert.ok(pool.every((item) => item.status === "waiting"));
});

test("an open Tech Board job first seen before the start date still appears", () => {
  const source = [order("37713", "In Progress", [{ jobId: "1", name: "Front bumper", technician: "Mario Butler", hours: 1, authorized: true }])];
  const board = schedule(source, [], techs, { ...opts, startDate: "2026-11-03", firstSeen: { "37713": "2026-10-01" } });
  const job = board.find((item) => item.roNumber === "37713" && item.status !== "front-office");
  assert.equal(job.tech, "MB");
});

test("an appointment with no employee does not unassign a job that has a Tekmetric tech", () => {
  const source = [order("38806", "Needs Diag", [{ jobId: "1", name: "Diagnostic Test", technician: "Mike Cook", hours: 1, authorized: true }])];
  const appt = { id: "n", ro: "38806", tech: null, date: today, startMinute: 0, endMinute: 60, key: "n|u|0|60|" };
  const board = schedule(source, [], techs, { ...opts, tekSchedule: [appt] });
  const job = board.find((item) => item.roNumber === "38806" && item.status !== "front-office");
  assert.equal(job.tech, "MC");
  assert.notEqual(job.tech, "UN");
});
