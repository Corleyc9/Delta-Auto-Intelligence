// v1.6.30: personal /tech opens on today's jobs with large tap targets and a 30-day sliding session.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { PERSONAL_TECH_SESSION_SECONDS, TECH_SESSION_SECONDS, createTechCookie, techSessionSeconds } from "../app/lib/tech-session.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("build is v1.6.30 or newer", () => {
  assert.match(APP_VERSION, /^v1\.6\.(30|[3-9]\d)$/);
});

test("a personal tech session lasts 30 days and slides; the shared shop login stays shorter", async () => {
  assert.equal(techSessionSeconds("personal"), 30 * 24 * 60 * 60);
  assert.equal(techSessionSeconds("shared"), 12 * 60 * 60);
  assert.equal(PERSONAL_TECH_SESSION_SECONDS, techSessionSeconds("personal"));
  assert.equal(TECH_SESSION_SECONDS, techSessionSeconds("shared"));
  const personal = await createTechCookie("test-secret", "MC", "v1");
  assert.match(personal, /HttpOnly/);
  assert.match(personal, /Secure/);
  assert.match(personal, /Max-Age=2592000/);
  const shared = await createTechCookie("test-secret", "tech", "abc", Date.now(), "shared");
  assert.match(shared, /Max-Age=43200/);
  assert.match(src("../app/api/tech/route.ts"), /personalCookie/);
  assert.doesNotMatch(src("../app/chatgpt-auth.ts"), /PERSONAL_TECH_SESSION_SECONDS/);
});

test("personal /tech leads with My jobs and fat-finger controls; the shared login still opens the board", () => {
  const page = src("../app/tech-board/TechPage.tsx");
  const css = src("../app/globals.css");
  assert.match(page, /data-testid="tech-my-jobs"/);
  assert.match(page, /data-testid="tech-schedule-toggle"/);
  assert.match(page, /My jobs/);
  assert.match(page, /Full schedule/);
  assert.match(page, /\[25, 50, 75\]/);
  assert.match(page, />Done</);
  assert.match(page, /Need parts/);
  assert.match(page, /Found an issue, attempting to fix/);
  assert.match(page, /Comment \(optional\)/);
  assert.match(page, /Sign out/);
  assert.match(page, /shared \|\| showSchedule/);
  assert.match(page, /mode="tech"/);
  assert.match(css, /\.tech-tap button, \.tech-flags button \{[^}]*min-height:\s*48px/);
  assert.match(src("../app/lib/tech-session.ts"), /role === "shared" \? TECH_SESSION_SECONDS : PERSONAL_TECH_SESSION_SECONDS/);
});
