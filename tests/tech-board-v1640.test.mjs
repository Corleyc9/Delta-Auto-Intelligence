// v1.6.40: the wheel tick that reaches the top or bottom of the schedule keeps going on the page.
import assert from "node:assert/strict";
import test from "node:test";
import { APP_VERSION } from "../app/lib/version.ts";
import { planScheduleWheel } from "../app/tech-board/scroll-chain.ts";

const box = (scrollTop, clientHeight, scrollHeight) => ({ scrollTop, clientHeight, scrollHeight });

test("build is v1.6.40 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(40|[4-9]\d)$/);
});

test("a wheel that crosses 5 PM splits between the schedule and the page", () => {
  const down = planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 100, deltaMode: 0, nested: [], board: box(770, 200, 1000),
  });
  assert.deepEqual(down, { kind: "chain", deltaX: 0, nested: 0, board: 30, page: 70 });
  const up = planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: -80, deltaMode: 0, nested: [], board: box(25, 200, 1000),
  });
  assert.deepEqual(up, { kind: "chain", deltaX: 0, nested: 0, board: -25, page: -55 });
  assert.equal(planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 80, deltaY: 10, deltaMode: 0, nested: [], board: box(0, 200, 800),
  }).kind, "native");
  assert.equal(planScheduleWheel({
    shiftKey: true, ctrlKey: false, deltaX: 0, deltaY: 100, deltaMode: 0, nested: [], board: box(770, 200, 1000),
  }).kind, "native");
});
