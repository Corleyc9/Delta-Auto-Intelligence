// v1.6.33: an open job stays on its Tekmetric tech when a sibling diag is in the front office.
import assert from "node:assert/strict";
import test from "node:test";
import { schedule, isBlocked } from "../app/tech-board/scheduler.ts";
import { normalizeJobs } from "../app/tech-board/ro-jobs.ts";
import { APP_VERSION } from "../app/lib/version.ts";

const techs = [["SW", "Stacy Williams"], ["AN", "Andrew Nelson"], ["BC", "Beau Corley"], ["MC", "Mike Cook"]]
  .map(([initials, name], i) => ({ initials, name, active: true, sortOrder: i, dailyHours: 8, dayMinutes: 480, diagBlockMinutes: 120 }));
const roster = techs.map(({ initials, name }) => ({ initials, name }));
const today = "2026-12-01";
const opts = { today, now: "2026-12-01T14:42:00.000Z", keepToday: true, approvedOnly: true, autoPlace: true, startDate: "2026-11-03" };
const order = (roNumber, label, jobs, extra = {}) => ({
  roNumber, label, section: extra.section || "work-in-progress", vehicle: "Truck", customer: "Pat", assignedInitials: [], ageDays: 30, soldHours: extra.soldHours || 2,
  jobs: normalizeJobs(jobs, roster),
});
const front = (ro, tech, laneDate = "2026-11-30") => ({
  ro, roNumber: ro.replace(/-J\d+$/, ""), tech, laneDate, position: 0, startMinute: -120, pinned: false, placedBy: "auto",
  status: "front-office", jobName: "Diagnostic Test", techEstimateHours: null, startedAt: null, durationMinutes: 15,
});
const onGrid = (board, roNumber, name) => board.find((job) => job.roNumber === roNumber && job.jobName === name && job.status !== "front-office" && !job.hidden);

test("build is v1.6.33 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[3-9]|[4-9]\d)$/);
});

test("38653: the open ABS job is on Stacy when the diagnostic is already in the front office", () => {
  const source = order("38653", "Part Arrived", [
    { jobId: "1", name: "Diagnostic Test", technician: "Stacy Williams", hours: 1, authorized: true, order: 1, completed: true },
    { jobId: "2", name: "Remove and Replace ABS Module", technician: "Stacy Williams", hours: 2, authorized: true, order: 2 },
  ]);
  const board = schedule([source], [front("38653-J1", "SW")], techs, { ...opts, firstSeen: { "38653": "2026-10-01" } });
  const diag = board.find((job) => job.roNumber === "38653" && job.jobName === "Diagnostic Test" && !job.hidden);
  const abs = onGrid(board, "38653", "Remove and Replace ABS Module");
  assert.equal(diag.status, "front-office");
  assert.equal(diag.tech, "SW");
  assert.ok(abs, "open sibling is on the grid");
  assert.equal(abs.tech, "SW");
  assert.ok(abs.startMinute >= 0);
});

test("38762: the fuel service goes to Stacy; Andrew's completed diag stays in the front office", () => {
  const source = order("38762", "Part Arrived", [
    { jobId: "1", name: "Diagnostic Test", technician: "Andrew Nelson", hours: 1, authorized: true, order: 1, completed: true },
    { jobId: "2", name: "Service Fuel System Service / Flush Dcr", technician: "Stacy Williams", hours: 1.5, authorized: true, order: 2 },
  ]);
  const board = schedule([source], [front("38762-J1", "AN")], techs, opts);
  const diag = board.find((job) => job.roNumber === "38762" && job.jobName === "Diagnostic Test" && !job.hidden);
  const fuel = onGrid(board, "38762", "Service Fuel System Service / Flush Dcr");
  assert.equal(diag.status, "front-office");
  assert.equal(diag.tech, "AN");
  assert.ok(fuel, "fuel service has its own block");
  assert.equal(fuel.tech, "SW");
  assert.notEqual(fuel.status, "front-office");
  const stale = schedule([order("38762", "Part Arrived", [
    { jobId: "2", name: "Service Fuel System Service / Flush Dcr", technician: "Stacy Williams", hours: 1.5, authorized: true, order: 2 },
  ])], [front("38762-J1", "AN")], techs, opts);
  assert.equal(stale.some((job) => job.roNumber === "38762" && job.jobName === "Diagnostic Test" && !job.hidden), false, "a diag Tekmetric no longer sends is not kept");
  assert.equal(onGrid(stale, "38762", "Service Fuel System Service / Flush Dcr").tech, "SW");
});

test("38749: Verified/Send Estimate older than the start date is placed on Beau", () => {
  const source = order("38749", "Verified/Send Estimate", [
    { jobId: "1", name: "Engine Mounts", technician: "Beau Corley", hours: 3.5, authorized: true },
  ], { section: "estimates", soldHours: 3.5 });
  const board = schedule([source], [], techs, { ...opts, firstSeen: { "38749": "2026-10-15" } });
  const job = onGrid(board, "38749", "Engine Mounts");
  assert.ok(job, "not hidden by the start date or the estimates section");
  assert.equal(job.tech, "BC");
  assert.equal(Math.round(job.durationMinutes / 6) / 10, 3.5);
});

test("waiting on parts and need-to-order stay off the grid", () => {
  assert.equal(isBlocked("Need to Order Parts"), true);
  assert.equal(isBlocked("Waiting on Parts"), true);
  assert.equal(isBlocked("Waiting/Cust. or Unit"), true);
  const source = [
    order("38648", "Need to Order Parts", [{ jobId: "1", name: "Remove & Replace Valve Cover Gasket", technician: "Mike Cook", hours: 2, authorized: true }]),
    order("38618", "Waiting on Parts", [{ jobId: "1", name: "Waiting job", technician: "Stacy Williams", hours: 1, authorized: true }]),
    order("38362", "Waiting/Cust. or Unit", [{ jobId: "1", name: "Customer job", technician: null, hours: 1, authorized: true }]),
  ];
  const board = schedule(source, [], techs, opts);
  assert.equal(board.some((job) => job.roNumber === "38648" && !job.hidden), false);
  assert.equal(board.some((job) => job.roNumber === "38618" && job.tech !== "UN" && !job.hidden), false);
  assert.ok(board.filter((job) => job.roNumber === "38362").every((job) => job.tech === "UN"));
});
