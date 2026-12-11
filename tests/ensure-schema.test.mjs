import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { handleApi, HttpError, jsonError, readJson } from "../app/lib/api-errors.ts";
import { isD1QuotaError } from "../db/d1-errors.ts";
import { ensureSchema, requireD1 } from "../db/ensure-schema.ts";

const D1_QUOTA_MESSAGE =
  "Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue using this database.";

function asD1(sqlite = new DatabaseSync(":memory:")) {
  const d1 = {
    prepare(sql) {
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
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
  return { sqlite, d1 };
}

function columnNames(sqlite, table) {
  return sqlite.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

test("requireD1 explains a missing Sites→Worker binding", () => {
  assert.throws(() => requireD1(undefined), /binding `DB` is unavailable/);
});

test("ensureSchema creates reader write tables on an empty database", async () => {
  const { sqlite, d1 } = asD1();
  await ensureSchema(d1);
  for (const table of ["shop_snapshots", "reader_status", "schedule_snapshots", "schedule_capture_request", "tekmetric_label_jobs", "ro_verification_cycles"]) {
    assert.ok(columnNames(sqlite, table).length > 0, table);
  }
  await d1.prepare(`
    INSERT INTO shop_snapshots
      (start_date, end_date, total_sales, gross_profit, labor_sales, technicians_json, captured_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind("2026-09-09", "2026-09-15", 1200, 800, 400, '{"period":"weekly","technicians":[{"name":"Beau"}]}', "2026-09-16T12:00:00Z").run();
  await d1.prepare(`
    INSERT INTO reader_status (id, status, detail, updated_at, version, build_hash)
    VALUES (1, ?, ?, ?, ?, ?)
  `).bind("ok", "running", "2026-09-16T12:00:00Z", "2.0.0", "bef75f17f257").run();
  await d1.prepare(`
    INSERT INTO schedule_snapshots
      (schedule_date, hour_key, hour_label, employees_json, appointments_json, raw_text, captured_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind("2026-09-16", "0800", "8:00 AM", "[]", "[]", "", "2026-09-16T13:00:00Z").run();
  const status = await d1.prepare(
    "SELECT status, version, build_hash FROM reader_status WHERE id = 1",
  ).first();
  assert.equal(status.status, "ok");
  assert.equal(status.build_hash, "bef75f17f257");
});

test("ensureSchema adds Tekmetric label columns on an existing verification table", async () => {
  const { sqlite, d1 } = asD1();
  sqlite.exec(`
    CREATE TABLE ro_verification_cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ro_number TEXT NOT NULL,
      customer TEXT NOT NULL,
      vehicle TEXT NOT NULL,
      service_writer TEXT NOT NULL,
      detail_url TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      section TEXT NOT NULL,
      diagnosed_at TEXT NOT NULL,
      verify_label_seen_at TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      verified_at TEXT,
      verified_by TEXT,
      verification_note TEXT NOT NULL DEFAULT '',
      last_seen_at TEXT NOT NULL
    );
  `);
  await ensureSchema(d1);
  const columns = columnNames(sqlite, "ro_verification_cycles");
  assert.ok(columns.includes("tekmetric_label_status"));
  assert.ok(columns.includes("tekmetric_label_target"));
  assert.ok(columns.includes("current_label"));
  assert.ok(columns.includes("current_label_source"));
  assert.ok(columns.includes("estimate_gp_per_hour"));
  assert.ok(columns.includes("queue_origin"));
  assert.ok(columns.includes("first_seen_at"));
  assert.ok(columnNames(sqlite, "verify_queue_policy").includes("not_graded_before"));
  assert.ok(columnNames(sqlite, "tekmetric_label_jobs").includes("target_label"));
});

test("ensureSchema adds payroll columns missing from an older table", async () => {
  const { sqlite, d1 } = asD1();
  sqlite.exec(`
    CREATE TABLE payroll_week_inputs (week_start TEXT PRIMARY KEY);
    INSERT INTO payroll_week_inputs (week_start) VALUES ('2026-12-09');
    CREATE TABLE payroll_shop_financials (week_start TEXT PRIMARY KEY);
    CREATE TABLE payroll_local_auth (id INTEGER PRIMARY KEY);
    CREATE TABLE payroll_pin_guard (id INTEGER PRIMARY KEY);
    CREATE TABLE payroll_settings (id INTEGER PRIMARY KEY);
    CREATE TABLE payroll_audit (id INTEGER PRIMARY KEY AUTOINCREMENT);
    CREATE TABLE payroll_tow_entries (id TEXT PRIMARY KEY);
    CREATE TABLE payroll_requests (id TEXT PRIMARY KEY);
    CREATE TABLE payroll_request_files (id TEXT PRIMARY KEY);
    CREATE TABLE payroll_employee_cash (employee_id TEXT PRIMARY KEY);
    CREATE TABLE payroll_week_cash (week_start TEXT PRIMARY KEY);
  `);
  await ensureSchema(d1);
  const expected = {
    payroll_week_inputs: ["week_start", "inputs_json", "updated_at"],
    payroll_shop_financials: ["week_start", "end_date", "source", "profit_sales", "parts_other", "sublet", "parts_cost", "fees_cost", "detail_json", "captured_at"],
    payroll_local_auth: ["id", "pin_salt", "pin_hash", "pin_iterations", "bot_key_hash", "updated_at"],
    payroll_pin_guard: ["id", "failures", "locked_until", "updated_at"],
    payroll_settings: ["id", "settings_json", "updated_at"],
    payroll_audit: ["id", "at", "actor", "source", "action", "week_start", "employee", "detail_json"],
    payroll_tow_entries: ["id", "week_start", "driver_id", "batch_id", "entry_json", "updated_at"],
    payroll_requests: ["id", "submitter", "created_at", "updated_at", "type", "driver_id", "employee_id", "week_start", "text", "status", "resolution_note", "links_json", "notification_status", "notification_error", "notification_attempts"],
    payroll_request_files: ["id", "request_id", "filename", "content_type", "size", "r2_key"],
    payroll_employee_cash: ["employee_id", "default_cash_pay", "cash_needed_threshold", "cash_mode", "updated_at"],
    payroll_week_cash: ["week_start", "employee_id", "cash_pay", "check_pay", "gross_pay", "cash_needed", "updated_at"],
  };
  for (const [table, columns] of Object.entries(expected)) {
    const present = columnNames(sqlite, table);
    for (const column of columns) assert.ok(present.includes(column), `${table}.${column}`);
  }
  const row = sqlite.prepare("SELECT week_start, inputs_json FROM payroll_week_inputs").get();
  assert.equal(row.week_start, "2026-12-09");
  assert.equal(row.inputs_json, "");
  await ensureSchema(asD1(sqlite).d1);
  assert.equal(sqlite.prepare("SELECT inputs_json FROM payroll_week_inputs").get().inputs_json, "");
});

test("ensureSchema adds missing version columns on a Sites-era reader_status table", async () => {
  const { sqlite, d1 } = asD1();
  sqlite.exec(`
    CREATE TABLE reader_status (
      id INTEGER PRIMARY KEY,
      status TEXT NOT NULL,
      detail TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO reader_status (id, status, detail, updated_at)
      VALUES (1, 'ok', 'legacy row', '2026-01-01T00:00:00Z');
  `);
  await ensureSchema(d1);
  assert.ok(columnNames(sqlite, "reader_status").includes("version"));
  assert.ok(columnNames(sqlite, "reader_status").includes("build_hash"));
  const row = await d1.prepare(
    "SELECT status, detail, updated_at, version, build_hash FROM reader_status WHERE id = 1",
  ).first();
  assert.equal(row.status, "ok");
  assert.equal(row.version, "");
});

test("a single failed CREATE INDEX in one D1 batch rolls back new reader tables", async () => {
  const { sqlite, d1 } = asD1();
  sqlite.exec(`
    CREATE TABLE shop_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      total_sales REAL NOT NULL,
      gross_profit REAL NOT NULL,
      labor_sales REAL NOT NULL,
      technicians_json TEXT NOT NULL
    );
  `);
  await assert.rejects(async () => {
    await d1.batch([
      d1.prepare(`CREATE TABLE IF NOT EXISTS reader_status (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        status TEXT NOT NULL,
        detail TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '',
        build_hash TEXT NOT NULL DEFAULT ''
      )`),
      d1.prepare("CREATE INDEX IF NOT EXISTS shop_snapshots_captured_idx ON shop_snapshots(captured_at DESC)"),
    ]);
  });
  assert.equal(columnNames(sqlite, "reader_status").length, 0);
});

test("jsonError returns a body the Windows reader can log", async () => {
  const response = jsonError(new Error("no such table: reader_status"), "reader-status failed");
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.error, "reader-status failed");
  assert.match(body.detail, /no such table: reader_status/);
});

test("handleApi turns thrown DB errors into JSON 500s instead of an empty body", async () => {
  const response = await handleApi("snapshot", async () => {
    throw new Error("D1_ERROR: no such table: shop_snapshots");
  });
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.error, "snapshot failed");
  assert.match(body.detail, /shop_snapshots/);
});

test("handleApi returns the Cloudflare D1 quota message as JSON 503", async () => {
  const wrapped = new Error("D1_ERROR");
  wrapped.cause = new Error(D1_QUOTA_MESSAGE);
  const response = await handleApi("snapshot", async () => {
    throw wrapped;
  });
  assert.equal(response.status, 503);
  assert.ok(Number(response.headers.get("Retry-After")) >= 60);
  const body = await response.json();
  assert.equal(body.code, "d1_quota");
  assert.match(body.error, /D1 free-tier daily limit exceeded/);
  assert.match(body.detail, /free tier daily row read limit/);
  assert.match(body.hint, /cannot restore reader sync/);
});

test("jsonError detects D1 quota from the Cloudflare console wording", async () => {
  assert.equal(isD1QuotaError(new Error(D1_QUOTA_MESSAGE)), true);
  const response = jsonError(new Error(`D1_ERROR: ${D1_QUOTA_MESSAGE}`), "reader-status failed");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.match(body.detail, /midnight UTC/);
});

test("ensureSchema does not re-run DDL after a D1 quota failure", async () => {
  let execCount = 0;
  const d1 = {
    prepare() {
      return { bind() { return this; }, async run() { throw new Error(D1_QUOTA_MESSAGE); } };
    },
    async exec() {
      execCount += 1;
      throw new Error(D1_QUOTA_MESSAGE);
    },
  };
  await assert.rejects(() => ensureSchema(d1), /row read limit/);
  await assert.rejects(() => ensureSchema(d1), /row read limit/);
  assert.equal(execCount, 1);
});

test("readJson rejects invalid bodies with HTTP 400", async () => {
  await assert.rejects(
    () => readJson(new Request("https://deltaintelligence.cc/api/snapshot", { method: "POST", body: "not-json" })),
    (error) => error instanceof HttpError && error.status === 400,
  );
});
