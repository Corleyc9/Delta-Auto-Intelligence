import assert from "node:assert/strict";
import { register } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureSchema } from "../db/ensure-schema.ts";
import { hashBotKey } from "../app/payroll/pin.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const key = "cfo-test-key";

function memoryDb() {
  const sqlite = new DatabaseSync(":memory:");
  const bound = (statement, args) => ({
    async first() {
      return statement.get(...args) ?? null;
    },
    async all() {
      return { results: statement.all(...args) };
    },
    async run() {
      statement.run(...args);
      return {};
    },
  });
  return {
    sqlite,
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const callable = bound(statement, []);
      return {
        ...callable,
        bind(...args) {
          return bound(statement, args);
        },
      };
    },
    async exec(sql) {
      sqlite.exec(sql);
    },
  };
}

const db = memoryDb();
globalThis.__payrollRuntimeEnv = { DB: db };

register(pathToFileURL(join(root, "tests/module-hooks.mjs")), {
  parentURL: import.meta.url,
  data: { root },
});

test("GET /api/payroll/bot reads an empty database with a stored key hash", async () => {
  await ensureSchema(db);
  db.sqlite.prepare(
    `INSERT INTO payroll_local_auth (id, pin_salt, pin_hash, pin_iterations, bot_key_hash, updated_at) VALUES (1, '', '', 0, ?, ?)`,
  ).run(await hashBotKey(key), new Date().toISOString());
  const { GET } = await import("../app/api/payroll/bot/route.ts");
  const response = await GET(new Request("https://deltaintelligence.cc/api/payroll/bot", {
    headers: { Authorization: `Bearer ${key}` },
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.match(body.openWeek.start, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Array.isArray(body.employees) && body.employees.length > 0);
  const denied = await GET(new Request("https://deltaintelligence.cc/api/payroll/bot", {
    headers: { Authorization: "Bearer wrong-key" },
  }));
  const deniedBody = await denied.json();
  assert.equal(denied.status, 401);
  assert.equal(deniedBody.error, "Invalid payroll bot key");
});

test("GET /api/payroll/bot reads a week table that predates inputs_json", async () => {
  const older = memoryDb();
  older.sqlite.exec(`
    CREATE TABLE payroll_week_inputs (week_start TEXT PRIMARY KEY);
    INSERT INTO payroll_week_inputs (week_start) VALUES ('2026-12-09');
  `);
  globalThis.__payrollRuntimeEnv.DB = older;
  await ensureSchema(older);
  older.sqlite.prepare(
    `INSERT INTO payroll_local_auth (id, pin_salt, pin_hash, pin_iterations, bot_key_hash, updated_at) VALUES (1, '', '', 0, ?, ?)`,
  ).run(await hashBotKey(key), new Date().toISOString());
  const { GET } = await import("../app/api/payroll/bot/route.ts");
  const response = await GET(new Request("https://deltaintelligence.cc/api/payroll/bot", {
    headers: { Authorization: `Bearer ${key}` },
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(older.sqlite.prepare("SELECT inputs_json FROM payroll_week_inputs WHERE week_start = '2026-12-09'").get().inputs_json, "");
  assert.ok(body.employees.length > 0);
});
