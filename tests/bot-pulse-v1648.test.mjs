// v1.6.48: the read-only pulse follows main's Overview and the $150 / $190 GP/hr bands.
import assert from "node:assert/strict";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { GP_PER_HOUR_GOAL, GP_PER_HOUR_MINIMUM } from "../app/lib/goals.ts";

test("build is v1.6.48 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[8-9]|[5-9]\d)$/);
});

test("pulse still uses the $150 minimum and $190 goal", () => {
  assert.equal(GP_PER_HOUR_MINIMUM, 150);
  assert.equal(GP_PER_HOUR_GOAL, 190);
});
