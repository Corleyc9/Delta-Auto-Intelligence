// v1.6.44: partial refresh (no 20-minute full reload), archive for finished suggestions.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../app/lib/version.ts";
import { ARCHIVED_STATUS, BOARD_SUGGESTIONS_SQL, rowToSuggestion, suggestionArchive, suggestionUpdate, suggestionsQuery, visibleSuggestions } from "../app/tech-board/suggestions.ts";

const src = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
async function loadSuggestions(database, tech, includeArchived = false) {
  const query = suggestionsQuery(tech, includeArchived);
  return database.sqlite.prepare(query.sql).all(...query.binds).map(rowToSuggestion);
}
function d1() {
  const sqlite = new DatabaseSync(":memory:");
  const stmt = (sql, values = []) => ({ bind: (...v) => stmt(sql, v), run: async () => sqlite.prepare(sql).run(...values),
    first: async () => sqlite.prepare(sql).get(...values) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values) }) });
  return { prepare: (sql) => stmt(sql), sqlite };
}

test("build is v1.6.44 or later", () => assert.match(APP_VERSION, /^v1\.6\.(4[4-9]|[5-9]\d)$/));

test("the dashboard no longer reloads the whole page on a timer", () => {
  const page = src("../app/page.tsx");
  assert.doesNotMatch(page, /setInterval\(\(\) => window\.location\.reload\(\)/);
  assert.match(page, /setInterval\(refreshSlowData, 20 \* 60 \* 1000\)/);
  // The only reloads left are the ones right after sign in / sign out.
  assert.equal((page.match(/window\.location\.reload\(\)/g) ?? []).length, 2);
  assert.match(page, /function refreshSlowData\(\)/);
});

test("the board and tech page poll JSON; nothing reloads the page on its own", () => {
  for (const file of ["../app/tech-board/TechBoardPanel.tsx", "../app/tech-board/TechPage.tsx"]) {
    const text = src(file);
    assert.match(text, /setInterval\((load|\(\) => load)/);
    assert.doesNotMatch(text.replace(/onClick=\{\(\) => window\.location\.reload\(\)\}/g, ""), /location\.reload|router\.refresh/);
  }
});

test("a newer build shows a reload button instead of reloading by itself", () => {
  const panel = src("../app/tech-board/TechBoardPanel.tsx");
  assert.match(panel, /board\.version !== APP_VERSION/);
  assert.match(panel, /tb-new-version/);
});

test("a half-typed suggestion is kept in localStorage until it is sent", () => {
  const box = src("../app/tech-board/SuggestionBox.tsx");
  assert.match(box, /localStorage\.setItem\(DRAFT_KEY\(mode\)/);
  assert.match(box, /localStorage\.removeItem\(DRAFT_KEY\(mode\)\)/);
});

test("suggestionArchive archives by id, restores to Done, keeps the reply out of it", () => {
  assert.deepEqual(suggestionArchive({ id: 14 }), { id: 14, archived: true, status: ARCHIVED_STATUS });
  assert.deepEqual(suggestionArchive({ id: "12", archived: false }), { id: 12, archived: false, status: "Done" });
  assert.ok("error" in suggestionArchive({}));
  assert.ok("error" in suggestionArchive({ id: -3 }));
  assert.ok("error" in suggestionUpdate({ id: 3, status: "Archived" }), "Archived only comes through the archive action");
});

test("archived suggestions are hidden by default and come back with includeArchived", async () => {
  const database = d1();
  database.sqlite.exec(BOARD_SUGGESTIONS_SQL);
  const add = (text, tech, status = "New") => database.sqlite.prepare(`INSERT INTO board_suggestions (text, category, submitter, submitter_tech, source, status, reply, created_at, updated_at) VALUES (?, 'Other', 'X', ?, ?, ?, 'Shipped', 't', 't')`).run(text, tech, tech ? "tech" : "writer", status);
  add("one", null); add("two", "MC", "Archived"); add("three", "MC", "Done"); add("four", null, "Archived");
  assert.deepEqual((await loadSuggestions(database)).map((item) => item.text), ["three", "one"]);
  assert.deepEqual((await loadSuggestions(database, "MC")).map((item) => item.text), ["three"]);
  assert.deepEqual((await loadSuggestions(database, undefined, true)).map((item) => item.text), ["four", "three", "two", "one"]);
  assert.equal((await loadSuggestions(database, undefined, true))[0].reply, "Shipped");
  assert.deepEqual(visibleSuggestions([{ status: "Archived" }, { status: "Done" }]).length, 1);
  assert.equal(rowToSuggestion(database.sqlite.prepare(`SELECT * FROM board_suggestions WHERE text = 'four'`).get()).status, "Archived");
});

test("archive is wired to the writer board, the bot API and the docs", () => {
  assert.match(src("../app/tech-board/actions.ts"), /"suggest-archive"/);
  assert.match(src("../app/tech-board/TechBoardPanel.tsx"), /suggest-archive/);
  const bot = src("../app/api/tech-board/bot/route.ts");
  assert.match(bot, /archive-suggestion/);
  assert.match(bot, /includeArchived/);
  assert.match(src("../app/lib/bot-auth.ts"), /archive-suggestion/);
  assert.match(src("../docs/bot-api.md"), /archive-suggestion/);
  // Archiving sends no Teams message.
  const action = src("../app/tech-board/actions.ts");
  const block = action.slice(action.indexOf('"suggest-archive") {'), action.indexOf('"shop-pin-set"'));
  assert.doesNotMatch(block, /recordSuggestionEvent|sendInstant/);
});
