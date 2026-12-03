// v1.6.36: the schedule side panel closes after a successful block edit and stays open when the save fails.
import assert from "node:assert/strict";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { closeBlockDrawer } from "../app/tech-board/drawer.ts";

test("build is v1.6.36 or later in this series", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[6-9]|[4-9]\d)$/);
});

test("a successful block edit closes the drawer; a failed one does not", () => {
  for (const action of ["edit", "update", "unpin", "delete"]) assert.equal(closeBlockDrawer(action, true), true, action);
  for (const action of ["edit", "update", "unpin", "delete"]) assert.equal(closeBlockDrawer(action, false), false, action);
  assert.equal(closeBlockDrawer("checkin-set", true), false);
  assert.equal(closeBlockDrawer("ro-vin-set", true), false);
  assert.equal(closeBlockDrawer("identifix-request", true), false);
});
