// v1.6.29: the job-board ingest keeps concern, parts status, and labor lines.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { sanitizeReaderJob } from "../app/tech-board/job-detail.ts";
import { normalizeJobs } from "../app/tech-board/ro-jobs.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("build is v1.6.29", () => {
  assert.match(APP_VERSION, /^v1\.6\.(29|[3-9]\d)$/);
});

test("the job-board sanitizer keeps concern, parts, and labor lines and drops the rest", () => {
  const long = "P".repeat(200);
  const lines = Array.from({ length: 25 }, (_, index) => ({ name: "L".repeat(200), hours: index + 0.25 }));
  const clean = sanitizeReaderJob({
    jobId: "9", name: "Brakes", techInitials: "sw", hours: 2, order: 3, completed: false,
    technician: "Stacy Williams", authorized: true, loggedSeconds: 90,
    customerConcern: "  Grinds when stopping  ", partsStatus: `  ${long}  `, laborLines: lines,
    complaint: "ignored when concern alias is set", note: "not a board field",
  }, 0);
  assert.equal(clean.concern, "Grinds when stopping");
  assert.equal(clean.partsStatus.length, 120);
  assert.equal(clean.partsStatus, long.slice(0, 120));
  assert.equal(clean.laborLines.length, 20);
  assert.equal(clean.laborLines[0].name.length, 120);
  assert.equal(clean.laborLines[0].hours, 0.25);
  assert.equal(clean.techInitials, "SW");
  assert.equal(clean.authorized, true);
  assert.equal(clean.loggedSeconds, 90);
  assert.equal(clean.note, undefined);
  assert.equal(clean.complaint, undefined);
  const fromComplaint = sanitizeReaderJob({ name: "Diag", complaint: " No start " }, 1);
  assert.equal(fromComplaint.concern, "No start");
  assert.equal(fromComplaint.partsStatus, undefined);
  assert.equal(fromComplaint.laborLines, undefined);
});

test("sanitized jobs still become the card detail used by the board and the bot list", () => {
  const clean = sanitizeReaderJob({
    jobId: "4", name: "Pads", hours: 1.2, authorized: true,
    concern: "Pulls left", partsStatus: "Pads here", laborLines: [{ name: "R&R pads", hours: 1.2 }],
  }, 0);
  const [job] = normalizeJobs([clean], [{ initials: "SW", name: "Stacy Williams" }]);
  assert.match(job.detail, /Pulls left/);
  assert.match(job.detail, /Pads here/);
  assert.match(job.detail, /R&R pads/);
  const bot = src("../app/api/tech-board/bot/route.ts");
  assert.match(bot, /jobDetail: job\.jobDetail/);
  assert.match(bot, /concern: detail\?\.concern/);
  assert.match(bot, /partsStatus: detail\?\.partsStatus/);
  assert.match(bot, /laborLines: detail\?\.laborLines/);
  assert.match(src("../app/api/job-board/route.ts"), /sanitizeReaderJob\(job, index\)/);
});
