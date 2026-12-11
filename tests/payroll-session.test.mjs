import assert from "node:assert/strict";
import { register } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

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
      return {
        bind(...args) {
          return bound(statement, args);
        },
        run() {
          return bound(statement, []).run();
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

test("creating a payroll PIN uses runtimeEnv() as the env object", async () => {
  const { POST } = await import("../app/api/payroll/session/route.ts");
  const response = await POST(new Request("https://deltaintelligence.cc/api/payroll/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create", pin: "1357", confirm: "1357" }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  const row = db.sqlite.prepare("SELECT pin_hash, pin_iterations FROM payroll_local_auth WHERE id = 1").get();
  assert.equal(typeof row.pin_hash, "string");
  assert.ok(row.pin_hash.length > 0);
  assert.equal(row.pin_iterations, 10_000);
  assert.match(response.headers.get("set-cookie") || "", /delta_payroll_session=/);
});
