// v1.6.38: a vertical wheel over the schedule scrolls the grid, then the page at the top and bottom.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../app/lib/version.ts";
import { planScheduleWheel } from "../app/tech-board/scroll-chain.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const box = (scrollTop, clientHeight, scrollHeight, overflowY) => ({ scrollTop, clientHeight, scrollHeight, ...(overflowY ? { overflowY } : {}) });

test("build is v1.6.38 or later in this series", () => {
  assert.match(APP_VERSION, /^v1\.6\.(3[89]|[4-9]\d)$/);
});

test("the schedule scrolls inside its box and does not trap the wheel at the edges", () => {
  const css = src("../app/globals.css");
  const panel = src("../app/tech-board/TechBoardPanel.tsx");
  assert.match(css, /\.tb-board \{[^}]*overflow-y: auto;[^}]*overscroll-behavior-y: auto/s);
  assert.match(css, /\.tb-board \{[^}]*overflow-x: auto;[^}]*overscroll-behavior-x: contain/s);
  assert.match(css, /\.tb-front\.tb-front-office \{[^}]*max-height: 168px;[^}]*overflow-y: auto;[^}]*overscroll-behavior-y: auto/s);
  assert.doesNotMatch(css, /\.tb-front\.tb-front-office \{[^}]*overscroll-behavior:\s*contain/);
  assert.match(panel, /handleScheduleWheel/);
  assert.match(panel, /passive:\s*false/);
  assert.match(panel, /Math\.round\(minute \/ 15\) \* 15/);
  assert.match(panel, /function startResize/);
});

test("vertical wheel stays in the schedule until an edge, then targets the page", () => {
  const board = box(40, 200, 800);
  assert.deepEqual(planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 80, deltaMode: 0, nested: [], board }), { kind: "chain", deltaX: 0, nested: 0, board: 80, page: 0 });
  assert.deepEqual(planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 4, deltaY: -30, deltaMode: 0, nested: [], board }), { kind: "chain", deltaX: 4, nested: 0, board: -30, page: 0 });
  const atBottom = planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 50, deltaMode: 0, nested: [], board: box(600, 200, 800) });
  assert.deepEqual(atBottom, { kind: "chain", deltaX: 0, nested: 0, board: 0, page: 50 });
  const atTop = planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: -40, deltaMode: 0, nested: [], board: box(0, 200, 800) });
  assert.deepEqual(atTop, { kind: "chain", deltaX: 0, nested: 0, board: 0, page: -40 });
  // The tick that crosses the edge keeps the leftover on the page instead of dropping it.
  const crossDown = planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 100, deltaMode: 0, nested: [], board: box(770, 200, 1000) });
  assert.deepEqual(crossDown, { kind: "chain", deltaX: 0, nested: 0, board: 30, page: 70 });
  const crossUp = planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: -80, deltaMode: 0, nested: [], board: box(25, 200, 1000) });
  assert.deepEqual(crossUp, { kind: "chain", deltaX: 0, nested: 0, board: -25, page: -55 });
  // Sideways-only grid: nothing vertical to scroll, so the page must move.
  const wideOnly = planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 90, deltaMode: 0, nested: [], board: box(0, 240, 240) });
  assert.deepEqual(wideOnly, { kind: "chain", deltaX: 0, nested: 0, board: 0, page: 90 });
  const wideUp = planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: -70, deltaMode: 0, nested: [], board: box(0, 240, 240) });
  assert.deepEqual(wideUp, { kind: "chain", deltaX: 0, nested: 0, board: 0, page: -70 });
});

test("shift-wheel and sideways pans stay native; a nested row scrolls, then the schedule", () => {
  const board = box(0, 200, 800);
  assert.equal(planScheduleWheel({ shiftKey: true, ctrlKey: false, deltaX: 0, deltaY: 100, deltaMode: 0, nested: [], board }).kind, "native");
  assert.equal(planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 80, deltaY: 10, deltaMode: 0, nested: [], board }).kind, "native");
  assert.equal(planScheduleWheel({ shiftKey: false, ctrlKey: true, deltaX: 0, deltaY: 100, deltaMode: 0, nested: [], board }).kind, "native");
  const pile = box(10, 70, 200, "auto");
  assert.deepEqual(planScheduleWheel({ shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 40, deltaMode: 0, nested: [pile], board }), { kind: "chain", deltaX: 0, nested: 40, board: 0, page: 0 });
  const pileEdge = planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 12, deltaY: 36, deltaMode: 0, nested: [box(130, 70, 200, "auto")], board,
  });
  assert.deepEqual(pileEdge, { kind: "chain", deltaX: 12, nested: 0, board: 36, page: 0 });
  const pileCross = planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 50, deltaMode: 0, nested: [box(100, 80, 200, "auto")], board,
  });
  assert.deepEqual(pileCross, { kind: "chain", deltaX: 0, nested: 20, board: 30, page: 0 });
  const bothEdges = planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 36, deltaMode: 0, nested: [box(130, 70, 200, "auto")], board: box(600, 200, 800),
  });
  assert.deepEqual(bothEdges, { kind: "chain", deltaX: 0, nested: 0, board: 0, page: 36 });
  const lines = planScheduleWheel({
    shiftKey: false, ctrlKey: false, deltaX: 0, deltaY: 3, deltaMode: 1, nested: [], board: box(0, 100, 100), lineHeight: 16,
  });
  assert.deepEqual(lines, { kind: "chain", deltaX: 0, nested: 0, board: 0, page: 48 });
});

test("headless chrome: wheel over the schedule, its edges, and the rest of the page", async (t) => {
  const chromePath = ["/usr/bin/google-chrome-stable", "/usr/local/bin/google-chrome"].find((path) => existsSync(path));
  if (!chromePath) {
    t.skip("chrome is not installed");
    return;
  }
  const stripped = stripTypeScriptTypes(src("../app/tech-board/scroll-chain.ts"));
  const html = `<!doctype html><meta charset="utf-8"><title>schedule wheel</title>
<style>
  body { margin: 0; font: 16px/1.2 sans-serif; }
  #above, #below, #mid { height: 900px; }
  .tb-board { width: 420px; max-height: 280px; overflow-x: auto; overflow-y: auto; overscroll-behavior-x: contain; overscroll-behavior-y: auto; background: #dde; }
  .tb-front.tb-front-office { max-height: 70px; overflow-y: auto; overscroll-behavior-y: auto; background: #fdd; }
  .pile { height: 200px; }
  .wide { width: 1100px; }
  .grid { height: 700px; background: #cdf; }
  .short-grid { height: 80px; background: #dfd; }
  #short { margin-top: 24px; }
</style>
<div id="above">above</div>
<div id="board" class="tb-board">
  <div id="front" class="tb-front tb-front-office"><div id="pile" class="pile">front</div></div>
  <div id="grid" class="wide grid">grid</div>
</div>
<div id="mid">between</div>
<div id="short" class="tb-board"><div id="shortGrid" class="wide short-grid">short</div></div>
<div id="below">below</div>
<script type="module">
${stripped}
for (const board of document.querySelectorAll(".tb-board")) {
  board.addEventListener("wheel", (event) => handleScheduleWheel(board, event), { passive: false });
}
window.addEventListener("wheel", (event) => { window.__prevented = event.defaultPrevented; }, { passive: true });
window.__ready = true;
</script>`;
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const dir = mkdtempSync(`${tmpdir()}/schedule-wheel-`);
  const debugPort = 20000 + (process.pid % 20000);
  const logs = [];
  const chrome = spawn(chromePath, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--window-size=1280,800", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${dir}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"], detached: true });
  let stderr = "";
  chrome.stderr.on("data", (chunk) => { stderr += chunk; });
  try {
    let version;
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
        if (res.ok) { version = await res.json(); break; }
      } catch { /* chrome is still starting */ }
      await delay(100);
    }
    if (!version) throw new Error(`chrome debugger did not start\n${stderr.slice(-500)}`);
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const page = list.find((item) => item.type === "page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
    let id = 0;
    const pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === "Runtime.exceptionThrown") logs.push(msg.params?.exceptionDetails?.text || "exception");
      if (msg.method === "Runtime.consoleAPICalled") logs.push((msg.params?.args || []).map((arg) => arg.value || arg.description).join(" "));
      if (msg.id && pending.has(msg.id)) {
        const waiter = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
        else waiter.resolve(msg.result);
      }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const msgId = ++id;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params }));
    });
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    let ready = false;
    for (let i = 0; i < 30; i++) {
      const result = await send("Runtime.evaluate", { expression: "Boolean(window.__ready)", returnByValue: true });
      if (result.result?.value) { ready = true; break; }
      await delay(50);
    }
    if (!ready) throw new Error(`page script did not start ${logs.join(" | ")}`);
    const evalJs = async (expression) => {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception || result.exceptionDetails));
      return result.result.value;
    };
    const metrics = () => evalJs(`({
      page: document.scrollingElement.scrollTop,
      board: board.scrollTop,
      boardMax: board.scrollHeight - board.clientHeight,
      boardLeft: board.scrollLeft,
      front: front.scrollTop,
      frontMax: front.scrollHeight - front.clientHeight,
      short: short.scrollTop,
      shortMax: short.scrollHeight - short.clientHeight,
      shortLeft: short.scrollLeft,
      prevented: window.__prevented,
    })`);
    const place = async (elementId) => evalJs(`(() => {
      const el = document.getElementById(${JSON.stringify(elementId)});
      const docTop = el.getBoundingClientRect().top + document.scrollingElement.scrollTop;
      document.scrollingElement.scrollTop = Math.max(0, docTop - 80);
      const r = el.getBoundingClientRect();
      const left = Math.max(r.left, 0);
      const right = Math.min(r.right, innerWidth - 1);
      const top = Math.max(r.top, 0);
      const bottom = Math.min(r.bottom, innerHeight - 1);
      const x = left + Math.min(36, Math.max(4, (right - left) / 2));
      const y = top + Math.max(4, Math.min((bottom - top) / 2, bottom - top - 4));
      const hit = document.elementFromPoint(x, y);
      return { x, y, hit: hit ? (hit.id || hit.className) : null, top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight };
    })()`);
    const wheel = async (x, y, deltaX, deltaY, modifiers = 0) => {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX, deltaY, modifiers, pointerType: "mouse" });
      await delay(40);
    };
    const closeTo = (actual, expected, label, extra) => {
      assert.ok(Math.abs(actual - expected) <= 1, `${label}: expected ${expected}, got ${actual} ${JSON.stringify(extra)}`);
    };

    await evalJs("board.scrollTop = 0; board.scrollLeft = 0; front.scrollTop = 0;");
    let point = await place("board");
    assert.ok(point.top >= 0 && point.bottom <= point.vh, `board not on screen ${JSON.stringify(point)}`);
    let before = await metrics();
    await wheel(point.x, point.y, 0, 120);
    let after = await metrics();
    closeTo(after.board - before.board, 120, "down over schedule scrolls the grid", { before, after, point });
    closeTo(after.page - before.page, 0, "down over schedule does not move the page yet", { before, after });
    assert.equal(after.prevented, true, "vertical wheel is taken over so the leftover can chain");

    before = await metrics();
    await wheel(point.x, point.y, 0, -80);
    after = await metrics();
    closeTo(after.board - before.board, -80, "up over schedule scrolls the grid", { before, after });
    closeTo(after.page - before.page, 0, "up over schedule does not move the page yet", { before, after });

    await evalJs("board.scrollTop = Math.max(0, board.scrollHeight - board.clientHeight - 30);");
    point = await place("board");
    before = await metrics();
    await wheel(point.x, point.y, 0, 100);
    after = await metrics();
    closeTo(after.board - before.board, 30, "the tick that reaches the bottom finishes the schedule", { before, after, point });
    closeTo(after.page - before.page, 70, "the same tick keeps the leftover on the page", { before, after, point });
    assert.equal(after.prevented, true, "crossing the bottom cancels the trapped wheel");

    await evalJs("board.scrollTop = board.scrollHeight;");
    point = await place("board");
    before = await metrics();
    await wheel(point.x, point.y, 0, 110);
    after = await metrics();
    closeTo(after.board, before.boardMax, "schedule stays at its bottom edge", { before, after, point });
    closeTo(after.page - before.page, 110, "down at the bottom edge scrolls the page", { before, after, point });
    assert.equal(after.prevented, true, "bottom edge handoff cancels the trapped wheel");

    await evalJs("board.scrollTop = 0;");
    point = await place("board");
    before = await metrics();
    assert.ok(before.page > 80, `page has no room to scroll up ${JSON.stringify(before)}`);
    await wheel(point.x, point.y, 0, -90);
    after = await metrics();
    closeTo(after.board, 0, "schedule stays at its top edge", { before, after });
    closeTo(after.page - before.page, -90, "up at the top edge scrolls the page", { before, after });
    assert.equal(after.prevented, true, "top edge handoff cancels the trapped wheel");

    await evalJs("board.scrollTop = 20; document.scrollingElement.scrollTop = Math.max(document.scrollingElement.scrollTop, 200);");
    point = await place("board");
    before = await metrics();
    assert.ok(before.page > 80, `page has no room to scroll up ${JSON.stringify(before)}`);
    await wheel(point.x, point.y, 0, -90);
    after = await metrics();
    closeTo(after.board, 0, "the tick that reaches the top finishes the schedule", { before, after });
    closeTo(after.page - before.page, -70, "the same upward tick keeps the leftover on the page", { before, after });

    await evalJs("board.scrollLeft = 0; board.scrollTop = 40;");
    point = await place("board");
    before = await metrics();
    await wheel(point.x, point.y, 100, 0);
    after = await metrics();
    closeTo(after.boardLeft - before.boardLeft, 100, "sideways wheel pans the schedule", { before, after });
    closeTo(after.board - before.board, 0, "sideways wheel does not scroll vertically", { before, after });
    closeTo(after.page - before.page, 0, "sideways wheel does not move the page", { before, after });
    assert.equal(after.prevented, false);

    await evalJs("board.scrollLeft = 0;");
    point = await place("board");
    before = await metrics();
    await wheel(point.x, point.y, 0, 75, 8);
    after = await metrics();
    closeTo(after.boardLeft - before.boardLeft, 75, "shift-wheel pans the schedule sideways", { before, after });
    closeTo(after.board - before.board, 0, "shift-wheel does not scroll the schedule vertically", { before, after });
    closeTo(after.page - before.page, 0, "shift-wheel does not move the page", { before, after });

    await evalJs("front.scrollTop = 0; board.scrollTop = 0; board.scrollLeft = 0;");
    point = await place("front");
    assert.match(String(point.hit), /pile|front/, `wheel missed the front office row ${JSON.stringify(point)}`);
    before = await metrics();
    await wheel(point.x, point.y, 0, 60);
    after = await metrics();
    closeTo(after.front - before.front, 60, "front office row scrolls on its own", { before, after, point });
    closeTo(after.board - before.board, 0, "front office row does not scroll the schedule yet", { before, after });
    closeTo(after.page - before.page, 0, "front office row does not scroll the page yet", { before, after });
    assert.equal(after.prevented, true, "the front office wheel is taken over so it can chain");

    await evalJs("front.scrollTop = front.scrollHeight; board.scrollTop = 0;");
    point = await place("front");
    before = await metrics();
    await wheel(point.x, point.y, 0, 70);
    after = await metrics();
    closeTo(after.front, before.frontMax, "front office row stays at its bottom", { before, after, point });
    closeTo(after.board - before.board, 70, "front office edge hands off to the schedule", { before, after, point });
    closeTo(after.page - before.page, 0, "front office edge does not skip to the page while the schedule can scroll", { before, after });
    assert.equal(after.prevented, true);

    point = await place("above");
    before = await metrics();
    await wheel(point.x, point.y, 0, 80);
    after = await metrics();
    closeTo(after.page - before.page, 80, "wheel above the schedule scrolls the page", { before, after, point });
    closeTo(after.board - before.board, 0, "wheel above the schedule does not move the grid", { before, after });

    point = await place("mid");
    before = await metrics();
    await wheel(point.x, point.y, 0, -50);
    after = await metrics();
    closeTo(after.page - before.page, -50, "wheel between sections scrolls the page up", { before, after, point });

    point = await place("below");
    before = await metrics();
    await wheel(point.x, point.y, 0, 65);
    after = await metrics();
    closeTo(after.page - before.page, 65, "wheel below the schedule scrolls the page", { before, after, point });
    closeTo(after.board - before.board, 0, "wheel below the schedule does not move the grid", { before, after });

    await evalJs("short.scrollTop = short.scrollHeight; short.scrollLeft = 0;");
    point = await place("short");
    before = await metrics();
    await wheel(point.x, point.y, 0, 100);
    after = await metrics();
    closeTo(after.page - before.page, 100, "a sideways-only schedule does not swallow a downward wheel", { before, after, point });
    closeTo(after.short - before.short, 0, "sideways-only schedule has no vertical room", { before, after });
    await evalJs("document.scrollingElement.scrollTop = Math.max(document.scrollingElement.scrollTop, 200); short.scrollTop = 0;");
    point = await place("short");
    before = await metrics();
    await wheel(point.x, point.y, 0, -55);
    after = await metrics();
    closeTo(after.page - before.page, -55, "a sideways-only schedule does not swallow an upward wheel", { before, after, point });
    await evalJs("short.scrollLeft = 0;");
    point = await place("short");
    before = await metrics();
    await wheel(point.x, point.y, 90, 0);
    after = await metrics();
    closeTo(after.shortLeft - before.shortLeft, 90, "sideways wheel still pans a short schedule", { before, after });
    closeTo(after.page - before.page, 0, "sideways wheel on a short schedule does not move the page", { before, after });

    // A run of small trackpad-sized ticks must not drop the one that crosses 5 PM.
    await evalJs("board.scrollTop = Math.max(0, board.scrollHeight - board.clientHeight - 36); board.scrollLeft = 0;");
    point = await place("board");
    before = await metrics();
    for (let i = 0; i < 8; i++) await wheel(point.x, point.y, 2, 24);
    after = await metrics();
    closeTo(after.board, before.boardMax, "a run of small ticks ends at the bottom of the schedule", { before, after, point });
    closeTo(after.page - before.page, 8 * 24 - 36, "a run of small ticks keeps every leftover pixel on the page", { before, after, point });

    // A wheel the browser will not let us cancel still has to move the page once the schedule is at its edge.
    await evalJs("board.scrollTop = board.scrollHeight; document.scrollingElement.scrollTop = 120;");
    before = await metrics();
    await evalJs(`(() => {
      const grid = document.getElementById("grid");
      grid.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: false, deltaY: 30, deltaX: 0 }));
      grid.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: false, deltaY: 50, deltaX: 0 }));
    })()`);
    await delay(50);
    after = await metrics();
    closeTo(after.board, before.boardMax, "uncancelable ticks leave the schedule at its bottom", { before, after });
    closeTo(after.page - before.page, 80, "uncancelable ticks at the bottom still scroll the page", { before, after });

    ws.close();
  } finally {
    try { process.kill(-chrome.pid, "SIGKILL"); } catch { chrome.kill("SIGKILL"); }
    await delay(200);
    server.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* chrome may still be releasing the profile */ }
  }
});
