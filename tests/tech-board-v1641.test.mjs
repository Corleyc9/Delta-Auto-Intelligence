// v1.6.41: suggestion text keeps the line breaks that were stored.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { APP_VERSION } from "../app/lib/version.ts";
import { newSuggestion } from "../app/tech-board/suggestions.ts";

const src = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const TEXT = "Make the % buttons bigger\nAnd stack them\n\nOn the card";

test("build is v1.6.41 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(4[1-9]|[5-9]\d)$/);
});

test("a suggestion keeps internal line breaks on the way into storage", () => {
  assert.equal(newSuggestion({ text: TEXT, category: "Buttons" }, { name: "Devin" }).text, TEXT);
  assert.equal(newSuggestion({ text: `\n${TEXT}\n`, category: "Nope" }, { tech: "MC" }).text, TEXT);
  assert.equal(newSuggestion({ text: "  Hi there  ", category: "Other" }, {}).text, "Hi there");
  const store = src("../app/tech-board/store.ts");
  assert.match(store, /INSERT INTO board_suggestions \(text,/);
  assert.match(store, /\.bind\(value\.text, value\.category, value\.submitter/);
});

test("the writer list and the tech page both show suggestion text with its line breaks", () => {
  const box = src("../app/tech-board/SuggestionBox.tsx");
  const css = src("../app/globals.css");
  const rule = css.match(/\.tb-suggest-body \{[^}]+\}/);
  assert.ok(rule, "missing .tb-suggest-body rule");
  assert.match(rule[0], /white-space:\s*pre-wrap/);
  assert.match(rule[0], /overflow-wrap:\s*anywhere/);
  assert.match(box, /<strong>\{item\.text\}<\/strong>/);
  assert.equal(box.includes(".replace("), false);
  assert.match(src("../app/tech-board/TechBoardPanel.tsx"), /<SuggestionBox mode="writer"/);
  assert.match(src("../app/tech-board/TechPage.tsx"), /<SuggestionBox mode="tech"/);
  // Schedule notes reuse the same element, so they keep line breaks too.
  assert.match(src("../app/tech-board/ScheduleRequestBox.tsx"), /<div className="tb-suggest-body">\s*<strong>\{item\.text\}<\/strong>/);
});

test("rendered suggestion text keeps blank lines and a long word stays inside the row", async (t) => {
  const chromePath = ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/local/bin/google-chrome"].find((path) => existsSync(path));
  if (!chromePath) {
    t.skip("chrome is not installed");
    return;
  }
  const css = src("../app/globals.css").replace(/^@import\s+"tailwindcss";\s*/, "");
  const html = `<!doctype html><meta charset="utf-8"><title>suggestion lines</title>
<style>${css}
  #board { width: 280px; }
</style>
<div id="board" class="panel tb-requests tb-suggest-panel">
  <ul class="tb-list tb-suggest-list">
    <li>
      <i style="background:#1786e8"></i>
      <div class="tb-suggest-body">
        <strong id="kept">${TEXT}</strong>
        <span>Buttons · Devin · Dec 3 · <b class="tb-suggest-status">New</b></span>
      </div>
    </li>
    <li>
      <i style="background:#6b7280"></i>
      <div class="tb-suggest-body">
        <strong id="flat" style="white-space:normal">${TEXT}</strong>
        <span>collapsed</span>
      </div>
    </li>
    <li>
      <i style="background:#fcb70d"></i>
      <div class="tb-suggest-body">
        <strong id="long">${"A".repeat(80)}</strong>
        <span>Other</span>
      </div>
    </li>
  </ul>
</div>`;
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const dir = mkdtempSync(`${tmpdir()}/suggest-lines-`);
  const debugPort = 21000 + (process.pid % 20000);
  const chrome = spawn(chromePath, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--window-size=900,700", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${dir}`, "about:blank",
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
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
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
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await delay(200);
    const result = await send("Runtime.evaluate", {
      expression: `(() => {
        const kept = document.getElementById("kept");
        const flat = document.getElementById("flat");
        const long = document.getElementById("long");
        const board = document.getElementById("board");
        const style = getComputedStyle(kept);
        const lines = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        };
        return {
          whiteSpace: style.whiteSpace,
          overflowWrap: style.overflowWrap,
          keptLines: lines(kept),
          flatLines: lines(flat),
          keptHeight: kept.offsetHeight,
          flatHeight: flat.offsetHeight,
          longScroll: long.scrollWidth,
          longClient: long.clientWidth,
          boardScroll: board.scrollWidth,
          boardClient: board.clientWidth,
        };
      })()`,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    const measured = result.result.value;
    assert.equal(measured.whiteSpace, "pre-wrap");
    assert.equal(measured.overflowWrap, "anywhere");
    assert.ok(measured.keptLines >= 3, `expected the stored blank line to show, got ${JSON.stringify(measured)}`);
    assert.ok(measured.flatLines < measured.keptLines, `collapsed text should have fewer lines ${JSON.stringify(measured)}`);
    assert.ok(measured.keptHeight > measured.flatHeight, `line breaks should make the text taller ${JSON.stringify(measured)}`);
    assert.ok(measured.longScroll <= measured.longClient + 1, `long word overflowed the text ${JSON.stringify(measured)}`);
    assert.ok(measured.boardScroll <= measured.boardClient + 1, `long word overflowed the list ${JSON.stringify(measured)}`);
    ws.close();
  } finally {
    try { process.kill(-chrome.pid, "SIGKILL"); } catch { chrome.kill("SIGKILL"); }
    await delay(200);
    server.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* chrome may still be releasing the profile */ }
  }
});
