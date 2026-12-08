// v1.6.46: shop GP/hr minimum is $150 and the goal is $190.
import assert from "node:assert/strict";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { GP_PER_HOUR_GOAL, GP_PER_HOUR_MINIMUM } from "../app/lib/goals.ts";

test("build is v1.6.46 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[6-9]|[5-9]\d)$/);
});

test("shared shop targets are a $150 minimum and a $190 goal", () => {
  assert.equal(GP_PER_HOUR_MINIMUM, 150);
  assert.equal(GP_PER_HOUR_GOAL, 190);
});
