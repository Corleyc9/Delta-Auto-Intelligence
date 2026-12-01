// v1.6.28: Tekmetric assignment is the only auto-place, quieter Teams cards, morning digest, suggestion bot, job facts.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { morningDigestText } from "../app/tech-board/digest.ts";
import { readJobDetail } from "../app/tech-board/job-detail.ts";
import { schedule } from "../app/tech-board/scheduler.ts";
import { digestDue, shopClock } from "../app/tech-board/shop-time.ts";
import { hashPin, newSalt, sharedPinMatches, storedShopPin } from "../app/lib/tech-session.ts";
import { normalizeJobs } from "../app/tech-board/ro-jobs.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const techs = [["SW", "Stacy Williams"], ["MC", "Mike Cook"]].map(([initials, name], i) => ({ initials, name, active: true, sortOrder: i, dayMinutes: 480, diagBlockMinutes: 120, dayStartMinute: 480 }));
const opts = { today: "2026-11-04", now: "2026-11-04T15:00:00.000Z", keepToday: true, approvedOnly: true, autoPlace: true };
const ro = (n, extra = {}) => ({ roNumber: n, label: "Ready", section: "work-in-progress", vehicle: "Truck", customer: "Pat",
  jobs: [{ jobId: "1", name: "Brakes", hours: 1, order: 1, approved: true, techInitials: null, technician: null, ...extra }] });

test("build is v1.6.28", () => {
  assert.match(APP_VERSION, /^v1\.6\.(2[89]|[3-9]\d)$/);
});

test("auto-place follows Tekmetric's tech and leaves unassigned work for the writers", () => {
  const open = schedule([ro("1")], [], techs, opts).find((job) => job.roNumber === "1");
  assert.equal(open.tech, "UN");
  assert.match(open.needsPlacing, /not assigned/);
  const placed = schedule([ro("2", { techInitials: "SW", technician: "Stacy Williams" })], [], techs, opts).find((job) => job.roNumber === "2");
  assert.equal(placed.tech, "SW");
  assert.equal(placed.autoPlaced, true);
  const writer = [{ ro: "1", roNumber: "1", tech: "MC", laneDate: "2026-11-04", position: 0, startMinute: 180, pinned: true, placedBy: "writer", status: "ready" }];
  const kept = schedule([ro("1")], writer, techs, opts).find((job) => job.ro === "1" && !job.custom);
  assert.equal(kept.tech, "MC");
  assert.equal(kept.startMinute, 180);
  assert.equal(kept.placedBy, "writer");
});

test("weekend sends nothing; the digest is the 7:30 weekday window", () => {
  const saturday = shopClock(new Date("2026-11-07T13:30:00.000Z")); // 7:30 AM Chicago is CST (UTC-6) in November
  assert.equal(saturday.weekend, true);
  assert.equal(digestDue(saturday), false);
  const wednesday = shopClock(new Date("2026-11-04T13:30:00.000Z"));
  assert.equal(wednesday.weekend, false);
  assert.equal(wednesday.hour, 7);
  assert.equal(digestDue(wednesday), true);
  assert.equal(digestDue({ ...wednesday, minute: 15 }), false);
  const text = morningDigestText({
    label: "Wed Nov 4",
    columns: [{ name: "Stacy Williams", jobs: [{ ro: "38512", vehicle: "Sierra", job: "Brakes", hours: 1.5 }] }],
    needs: [{ ro: "38520", vehicle: "Truck", job: "Diag", why: "Tekmetric has not assigned a tech" }],
  });
  assert.match(text, /Morning board/);
  assert.match(text, /Stacy Williams/);
  assert.match(text, /RO#38512 Sierra · Brakes · 1.5h/);
  assert.match(text, /Needs placing \/ Unassigned \(1\)/);
});

test("job facts come only from fields the reader sends", () => {
  assert.equal(readJobDetail({ name: "Brakes", hours: 1 }), null);
  const detail = readJobDetail({ concern: " Grinds ", partsStatus: "Pads ordered", laborLines: [{ name: "R&R pads", hours: 1.2 }] });
  assert.equal(detail.concern, "Grinds");
  assert.equal(detail.partsStatus, "Pads ordered");
  assert.deepEqual(detail.laborLines, [{ name: "R&R pads", hours: 1.2 }]);
  const jobs = normalizeJobs([{ name: "Brakes", customerConcern: "Pulls left", partsStatus: "Here", labor: [{ name: "Pads", hours: 1 }] }], [{ initials: "SW", name: "Stacy Williams" }]);
  assert.match(jobs[0].detail, /Pulls left/);
});

test("a writer-stored shop PIN matches without keeping the PIN, and a wrong one does not", async () => {
  const salt = newSalt();
  const pin = "1357";
  const row = { salt, pin_hash: await hashPin(pin, salt, 1000), iterations: 1000 };
  assert.equal(await sharedPinMatches(pin, row, ""), "stored");
  assert.equal(await sharedPinMatches("9999", row, ""), null);
  assert.equal(storedShopPin({ salt: "env", pin_hash: "env" }), false);
  assert.equal(storedShopPin(row), true);
  assert.doesNotMatch(src("../app/tech-board/actions.ts"), /shop-pin-set[\s\S]{0,200}\d{4}/);
});

test("the new status, digest cron, and suggestion bot are wired", () => {
  for (const file of ["../app/tech-board/TechPage.tsx", "../app/tech-board/TechBoardPanel.tsx", "../app/api/tech/route.ts", "../app/tech-board/actions.ts"]) {
    assert.match(src(file), /Found an issue, attempting to fix/, file);
  }
  assert.match(src("../worker/index.ts"), /runMorningDigest/);
  assert.match(src("../app/api/tech-board/bot/route.ts"), /list-suggestions/);
  assert.match(src("../app/api/tech-board/bot/route.ts"), /set-suggestion/);
  assert.match(src("../app/tech-board/events.ts"), /weekend/);
  assert.match(src("../app/tech-board/events.ts"), /auto-placed/);
  assert.match(src("../app/tech-board/TechBoardPanel.tsx"), /shop-pin-set/);
});
