// v1.6.51: Tech Board schema runs once per D1 binding, and a failed run is tried again.
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { APP_VERSION } from "../app/lib/version.ts";

// store.ts uses extensionless imports that Vite resolves and node:test does not.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { initializeTechBoard } = await import("../app/tech-board/store.ts");

function memoryDb() {
  const sqlite = new DatabaseSync(":memory:");
  let schemaRuns = 0;
  const d1 = {
    prepare(sql) {
      if (String(sql).startsWith("CREATE TABLE IF NOT EXISTS board_jobs")) schemaRuns += 1;
      let bound = [];
      const statement = {
        bind(...params) {
          bound = params;
          return statement;
        },
        async run() {
          sqlite.prepare(sql).run(...bound);
          return { success: true };
        },
        async first() {
          return sqlite.prepare(sql).get(...bound) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...bound) };
        },
      };
      return statement;
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { d1, schemaRuns: () => schemaRuns };
}

test("build is v1.6.51 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(5[1-9]|[6-9]\d)$/);
});

test("initializeTechBoard runs the schema once and retries after a failure", async () => {
  const ready = memoryDb();
  await initializeTechBoard(ready.d1);
  await initializeTechBoard(ready.d1);
  await Promise.all([initializeTechBoard(ready.d1), initializeTechBoard(ready.d1)]);
  assert.equal(ready.schemaRuns(), 1);
  const tables = await ready.d1.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'board_jobs'").all();
  assert.equal(tables.results.length, 1);

  const other = memoryDb();
  await initializeTechBoard(other.d1);
  assert.equal(other.schemaRuns(), 1, "a different database still gets its own setup");

  const flaky = memoryDb();
  const realBatch = flaky.d1.batch.bind(flaky.d1);
  let failuresLeft = 1;
  flaky.d1.batch = async (statements) => {
    if (failuresLeft > 0) {
      failuresLeft -= 1;
      throw new Error("D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window");
    }
    return realBatch(statements);
  };
  await assert.rejects(() => initializeTechBoard(flaky.d1), /D1 DB is overloaded/);
  assert.equal(flaky.schemaRuns(), 1);
  await initializeTechBoard(flaky.d1);
  await initializeTechBoard(flaky.d1);
  assert.equal(flaky.schemaRuns(), 2);
  assert.equal(failuresLeft, 0);
});

test("overlapping initializeTechBoard calls share one schema run", async () => {
  const { d1, schemaRuns } = memoryDb();
  let release = () => {};
  const gate = new Promise((resolve) => { release = resolve; });
  const realBatch = d1.batch.bind(d1);
  let held = false;
  d1.batch = async (statements) => {
    if (!held) {
      held = true;
      await gate;
    }
    return realBatch(statements);
  };
  const first = initializeTechBoard(d1);
  const second = initializeTechBoard(d1);
  assert.equal(schemaRuns(), 1);
  release();
  await Promise.all([first, second]);
  await initializeTechBoard(d1);
  assert.equal(schemaRuns(), 1);
});
