// v1.6.32: every open Tekmetric job keeps its own block, and an assigned job does not sit in the pool.
import assert from "node:assert/strict";
import test from "node:test";
import { schedule } from "../app/tech-board/scheduler.ts";
import { normalizeJobs } from "../app/tech-board/ro-jobs.ts";
import { APP_VERSION } from "../app/lib/version.ts";

const techs = [["SW", "Stacy Williams"], ["MB", "Mario Butler"], ["MC", "Mike Cook"]]
  .map(([initials, name], i) => ({ initials, name, active: true, sortOrder: i, dailyHours: 8, dayMinutes: 480, diagBlockMinutes: 120 }));
const roster = techs.map(({ initials, name }) => ({ initials, name }));
const today = "2026-11-30";
const opts = { today, now: "2026-12-01T01:19:00.000Z", keepToday: true, approvedOnly: true, autoPlace: true };
const appt = { id: "a", ro: "38792", tech: "SW", date: today, startMinute: 90, endMinute: 150, key: "a|90|150|SW" };

const brister = (completed = false) => ({
  roNumber: "38792", label: "Part Arrived", section: "work-in-progress", vehicle: "2014 Tacoma", customer: "Brister",
  assignedInitials: [], ageDays: 2, soldHours: 1.6,
  jobs: normalizeJobs([
    { jobId: "1", name: "Diagnostic Test", technician: "Stacy Williams", hours: 1, authorized: true, order: 1, completed },
    { jobId: "2", name: "Rotate & Balance Tires", technician: "Mario Butler", hours: 0.6, authorized: true, order: 2 },
  ], roster),
});
const row = (ro, tech, extra = {}) => ({
  ro, roNumber: "38792", tech, laneDate: today, position: 0, startMinute: 90, pinned: false, placedBy: "auto",
  techEstimateHours: null, startedAt: null, autoPlaced: true, durationMinutes: 60, ...extra,
});
const jobsOf = (board) => board.filter((job) => job.roNumber === "38792" && !job.hidden && !job.custom);

test("build is v1.6.32 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[2-9]|[4-9]\d)$/);
});

test("38792: Stacy's diagnostic stays on the board when the rotate moves to Mario", () => {
  const board = schedule([brister()], [row("38792-J2", "SW")], techs, { ...opts, tekSchedule: [appt] });
  const diag = jobsOf(board).find((job) => job.jobName === "Diagnostic Test");
  const rotate = jobsOf(board).find((job) => job.jobName === "Rotate & Balance Tires");
  assert.ok(diag, "diagnostic has its own block");
  assert.equal(diag.tech, "SW");
  assert.equal(diag.startMinute, 90);
  assert.equal(rotate.tech, "MB");
  assert.notEqual(rotate.ro, diag.ro);
});

test("38792: a hidden diagnostic job key comes back when the RO has an appointment", () => {
  const board = schedule([brister()], [row("38792-J1", "SW", { hidden: true, jobName: "Diagnostic Test" }), row("38792-J2", "MB", { startMinute: 150, jobName: "Rotate & Balance Tires" })], techs, { ...opts, tekSchedule: [appt] });
  const diag = jobsOf(board).find((job) => job.jobName === "Diagnostic Test");
  assert.equal(diag.tech, "SW");
  assert.equal(diag.hidden, false);
});

test("38792: a completed diagnostic is not deleted when a sibling leaves the appointment", () => {
  const board = schedule([brister(true)], [row("38792", "SW", { jobName: "Rotate & Balance Tires" })], techs, { ...opts, tekSchedule: [appt] });
  const diag = board.find((job) => job.roNumber === "38792" && /Diagnostic Test/.test(job.jobName) && !job.hidden);
  const rotate = board.find((job) => job.roNumber === "38792" && /Rotate/.test(job.jobName) && !job.hidden);
  assert.ok(diag, "diagnostic is still a block");
  assert.equal(diag.status, "front-office");
  assert.equal(diag.tech, "SW");
  assert.equal(rotate.tech, "MB");
});

test("38723: assigned jobs leave the pool for Stacy, or her next shop day when today is full", () => {
  const carr = {
    roNumber: "38723", label: "Part Arrived", section: "work-in-progress", vehicle: "2017 Tahoe", customer: "Carr",
    assignedInitials: [], ageDays: 4, soldHours: 5.06,
    jobs: normalizeJobs([
      { jobId: "1", name: "Remove and Replace Radio Screen/Display Assembly", technician: "Stacy Williams", hours: 1.7, authorized: true, order: 1 },
      { jobId: "2", name: "Remove and Replace Transmission Cooler Lines", technician: "Stacy Williams", hours: 3.36, authorized: true, order: 2 },
    ], roster),
  };
  const filler = (ro, start, minutes) => ({
    ro, roNumber: ro, tech: "SW", laneDate: today, position: 0, startMinute: start, durationMinutes: minutes,
    pinned: false, placedBy: "auto", autoPlaced: true, techEstimateHours: null, startedAt: null,
  });
  const orders = [
    { roNumber: "111", label: "In Progress", section: "work-in-progress", vehicle: "Car", customer: "A", ageDays: 1, soldHours: 4, jobs: normalizeJobs([{ jobId: "1", name: "A", technician: "Stacy Williams", hours: 4, authorized: true }], roster) },
    { roNumber: "222", label: "In Progress", section: "work-in-progress", vehicle: "Car", customer: "B", ageDays: 1, soldHours: 3, jobs: normalizeJobs([{ jobId: "1", name: "B", technician: "Stacy Williams", hours: 3, authorized: true }], roster) },
    carr,
  ];
  const board = schedule(orders, [filler("111", 0, 240), filler("222", 300, 180)], techs, opts);
  const blocks = board.filter((job) => job.roNumber === "38723" && !job.hidden);
  assert.ok(blocks.length >= 1);
  assert.ok(blocks.every((job) => job.tech === "SW"), "assigned work is not left in the pool");
  assert.ok(blocks.some((job) => job.laneDate > today), "today is full, so the block starts on a later SW day");
  assert.match(blocks[0].jobName, /Radio Screen/);
  assert.match(blocks[0].jobName, /Transmission Cooler/);
});

test("38723: a writer-pinned pool block stays put and shows the Tekmetric tech", () => {
  const carr = {
    roNumber: "38723", label: "Part Arrived", section: "work-in-progress", vehicle: "2017 Tahoe", customer: "Carr",
    assignedInitials: [], ageDays: 4, soldHours: 5.06,
    jobs: normalizeJobs([
      { jobId: "1", name: "Remove and Replace Radio Screen/Display Assembly", technician: "Stacy Williams", hours: 1.7, authorized: true, order: 1 },
      { jobId: "2", name: "Remove and Replace Transmission Cooler Lines", technician: "Stacy Williams", hours: 3.36, authorized: true, order: 2 },
    ], roster),
  };
  const pinned = { ro: "38723-J1", roNumber: "38723", tech: "UN", laneDate: today, position: 0, startMinute: 0, pinned: true, placedBy: "writer", techEstimateHours: null, startedAt: null, durationMinutes: 304, status: "part-arrived" };
  const job = schedule([carr], [pinned], techs, opts).find((item) => item.ro === "38723-J1");
  assert.equal(job.tech, "UN");
  assert.equal(job.placedBy, "writer");
  assert.equal(job.techMismatch, "Tekmetric: SW");
});
