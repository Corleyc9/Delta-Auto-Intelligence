import { d1ErrorText as errorText, isD1QuotaError } from "./d1-errors.ts";

const TABLE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS shop_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    total_sales REAL NOT NULL,
    gross_profit REAL NOT NULL,
    labor_sales REAL NOT NULL,
    technicians_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS shop_snapshots_captured_idx ON shop_snapshots(captured_at DESC)`,
  `CREATE TABLE IF NOT EXISTS service_writer_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    writers_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS service_writer_snapshots_period_idx
    ON service_writer_snapshots (period, captured_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS job_board_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repair_orders_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reader_status (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    status TEXT NOT NULL,
    detail TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '',
    build_hash TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS ro_diagnosis_watch (
    ro_number TEXT PRIMARY KEY,
    needs_diag_present INTEGER NOT NULL DEFAULT 0,
    last_label TEXT NOT NULL DEFAULT '',
    last_seen_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ro_verification_cycles (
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
    last_seen_at TEXT NOT NULL,
    tekmetric_label_status TEXT NOT NULL DEFAULT '',
    tekmetric_label_target TEXT NOT NULL DEFAULT '',
    tekmetric_label_error TEXT NOT NULL DEFAULT '',
    tekmetric_label_updated_at TEXT,
    tekmetric_label_job_id INTEGER,
    current_label TEXT NOT NULL DEFAULT '',
    current_label_read_at TEXT,
    current_label_source TEXT NOT NULL DEFAULT '',
    estimate_gp_per_hour REAL,
    estimate_gp_read_at TEXT,
    queue_origin TEXT NOT NULL DEFAULT '',
    first_seen_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS verify_queue_policy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    not_graded_before TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS ro_verification_status_idx
    ON ro_verification_cycles (status, diagnosed_at DESC)`,
  `CREATE TABLE IF NOT EXISTS tekmetric_label_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ro_number TEXT NOT NULL,
    verification_id INTEGER,
    target_label TEXT NOT NULL,
    current_label TEXT NOT NULL DEFAULT '',
    detail_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    claimed_at TEXT,
    completed_at TEXT,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tekmetric_label_jobs_status_idx
    ON tekmetric_label_jobs (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS tekmetric_label_jobs_ro_idx
    ON tekmetric_label_jobs (ro_number, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ro_sold_hours_watch (
    ro_number TEXT PRIMARY KEY, sold_hours REAL NOT NULL DEFAULT 0, last_seen_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ro_sold_hours_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ro_number TEXT NOT NULL,
    customer TEXT NOT NULL DEFAULT '', vehicle TEXT NOT NULL DEFAULT '',
    hours_delta REAL NOT NULL, week_key TEXT NOT NULL, captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ro_sold_hours_events_week_idx
    ON ro_sold_hours_events (week_key, captured_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ro_sold_hours_watch_v2 (
    ro_number TEXT PRIMARY KEY, sold_hours REAL NOT NULL DEFAULT 0, last_seen_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ro_sold_hours_events_v2 (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ro_number TEXT NOT NULL,
    customer TEXT NOT NULL DEFAULT '', vehicle TEXT NOT NULL DEFAULT '',
    hours_delta REAL NOT NULL, week_key TEXT NOT NULL, captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ro_sold_hours_events_v2_week_idx
    ON ro_sold_hours_events_v2 (week_key, captured_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ticket_audit_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_date TEXT NOT NULL,
    audits_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ticket_audit_snapshots_captured_idx
    ON ticket_audit_snapshots (captured_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS ticket_audit_dispositions (
    ro_number TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    reason TEXT NOT NULL,
    hide_until TEXT,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS delta_ai_audits (
    ro_number TEXT PRIMARY KEY,
    customer TEXT NOT NULL DEFAULT '', vehicle TEXT NOT NULL DEFAULT '',
    service_writer TEXT NOT NULL DEFAULT '', detail_url TEXT NOT NULL DEFAULT '',
    source_hash TEXT NOT NULL, conclusion TEXT NOT NULL, summary TEXT NOT NULL,
    review_json TEXT NOT NULL, captured_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS delta_ai_audits_active_idx
    ON delta_ai_audits (active DESC, captured_at DESC)`,
  `CREATE TABLE IF NOT EXISTS delta_ai_cleared (
    ro_number TEXT PRIMARY KEY, source_hash TEXT NOT NULL, cleared_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS goal_miss_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    tickets_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS goal_miss_snapshots_captured_idx
    ON goal_miss_snapshots (captured_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS steer_opportunity_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    opportunities_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS steer_opportunity_snapshots_captured_idx
    ON steer_opportunity_snapshots (captured_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS steer_opportunity_actions (
    opportunity_key TEXT NOT NULL,
    list_date TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (opportunity_key, list_date)
  )`,
  `CREATE TABLE IF NOT EXISTS schedule_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_date TEXT NOT NULL,
    hour_key TEXT NOT NULL,
    hour_label TEXT NOT NULL,
    employees_json TEXT NOT NULL,
    appointments_json TEXT NOT NULL,
    raw_text TEXT NOT NULL DEFAULT '',
    captured_at TEXT NOT NULL,
    UNIQUE(schedule_date, hour_key)
  )`,
  `CREATE INDEX IF NOT EXISTS schedule_snapshots_date_idx
    ON schedule_snapshots (schedule_date DESC, hour_key DESC)`,
  `CREATE TABLE IF NOT EXISTS schedule_capture_request (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    status TEXT NOT NULL,
    requested_at TEXT NOT NULL,
    completed_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS schedule_snapshot_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    schedule_date TEXT NOT NULL,
    hour_key TEXT NOT NULL,
    object_key TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    UNIQUE(schedule_date, hour_key)
  )`,
  `CREATE TABLE IF NOT EXISTS lot_walk_audits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL DEFAULT 'uploaded',
    video_key TEXT NOT NULL,
    video_filename TEXT NOT NULL,
    video_size INTEGER NOT NULL DEFAULT 0,
    result_json TEXT,
    error_detail TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS lot_walk_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    audit_id INTEGER NOT NULL,
    file_key TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'image/jpeg',
    size INTEGER NOT NULL DEFAULT 0,
    caption TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS lot_walk_photos_audit_idx ON lot_walk_photos (audit_id, id)`,
  `CREATE TABLE IF NOT EXISTS tekmetric_customer_history (
    customer_key TEXT PRIMARY KEY, customer_name TEXT NOT NULL,
    customer_url TEXT NOT NULL, vehicles_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tekmetric_paid_ro_history (
    ro_number TEXT PRIMARY KEY, customer_key TEXT NOT NULL,
    customer_name TEXT NOT NULL, vehicle TEXT NOT NULL DEFAULT '',
    ro_url TEXT NOT NULL DEFAULT '', posted_date TEXT NOT NULL DEFAULT '',
    odometer_out TEXT NOT NULL DEFAULT '', total REAL NOT NULL DEFAULT 0,
    detail_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tekmetric_paid_ro_customer_idx
    ON tekmetric_paid_ro_history(customer_key, posted_date DESC)`,
  `CREATE TABLE IF NOT EXISTS warranty_claims (
    ro_number TEXT PRIMARY KEY,
    claim_json TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'needs_review',
    claim_number TEXT NOT NULL DEFAULT '',
    payment_amount REAL NOT NULL DEFAULT 0,
    review_note TEXT NOT NULL DEFAULT '',
    captured_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS warranty_claim_original_overrides (
    ro_number TEXT PRIMARY KEY,
    original_ro_number TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_week_inputs (
    week_start TEXT PRIMARY KEY,
    inputs_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS app_secrets (
    name TEXT PRIMARY KEY,
    encrypted_value TEXT NOT NULL,
    iv TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tekmetric_webhook_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    delivery_id TEXT NOT NULL UNIQUE,
    event_family TEXT NOT NULL,
    event_name TEXT NOT NULL,
    source_event TEXT NOT NULL DEFAULT '',
    shop_id TEXT NOT NULL DEFAULT '',
    shop_matches INTEGER NOT NULL DEFAULT 1,
    repair_order_id TEXT NOT NULL DEFAULT '',
    repair_order_number TEXT NOT NULL DEFAULT '',
    appointment_id TEXT NOT NULL DEFAULT '',
    payment_id TEXT NOT NULL DEFAULT '',
    inspection_id TEXT NOT NULL DEFAULT '',
    order_id TEXT NOT NULL DEFAULT '',
    customer TEXT NOT NULL DEFAULT '',
    vehicle TEXT NOT NULL DEFAULT '',
    service_writer TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    hours REAL,
    amount REAL,
    decision TEXT NOT NULL DEFAULT '',
    occurred_at TEXT,
    received_at TEXT NOT NULL,
    raw_headers_json TEXT NOT NULL DEFAULT '{}',
    raw_body TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    truncated INTEGER NOT NULL DEFAULT 0,
    side_effects_json TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE INDEX IF NOT EXISTS tekmetric_webhook_events_received_idx
    ON tekmetric_webhook_events (received_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS tekmetric_webhook_events_ro_idx
    ON tekmetric_webhook_events (repair_order_number, received_at DESC)`,
  `CREATE TABLE IF NOT EXISTS tekmetric_webhook_signals (
    signal_key TEXT PRIMARY KEY,
    event_id INTEGER,
    event_name TEXT NOT NULL,
    repair_order_number TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    occurred_at TEXT NOT NULL,
    received_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ro_approval_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ro_number TEXT NOT NULL,
    customer TEXT NOT NULL DEFAULT '',
    vehicle TEXT NOT NULL DEFAULT '',
    decision TEXT NOT NULL,
    hours REAL,
    occurred_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    webhook_event_id INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS ro_approval_events_ro_idx
    ON ro_approval_events (ro_number, occurred_at DESC)`,
  // Tech Board revisions suggestion box (same definition as app/tech-board/suggestions.ts and drizzle/0004).
  `CREATE TABLE IF NOT EXISTS board_suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    submitter TEXT NOT NULL DEFAULT '',
    submitter_tech TEXT,
    source TEXT NOT NULL DEFAULT 'writer',
    status TEXT NOT NULL DEFAULT 'New',
    reply TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_shop_financials (
    week_start TEXT PRIMARY KEY,
    end_date TEXT NOT NULL,
    source TEXT NOT NULL,
    profit_sales REAL NOT NULL,
    parts_other REAL NOT NULL,
    sublet REAL NOT NULL,
    parts_cost REAL NOT NULL DEFAULT 0,
    fees_cost REAL NOT NULL DEFAULT 0,
    detail_json TEXT NOT NULL DEFAULT '{}',
    captured_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_local_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pin_salt TEXT NOT NULL DEFAULT '',
    pin_hash TEXT NOT NULL DEFAULT '',
    pin_iterations INTEGER NOT NULL DEFAULT 0,
    bot_key_hash TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_pin_guard (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    settings_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    source TEXT NOT NULL,
    action TEXT NOT NULL,
    week_start TEXT NOT NULL DEFAULT '',
    employee TEXT NOT NULL DEFAULT '',
    detail_json TEXT NOT NULL DEFAULT '{}'
  )`,
  `CREATE INDEX IF NOT EXISTS payroll_audit_week_idx ON payroll_audit (week_start, id DESC)`,
  `CREATE TABLE IF NOT EXISTS payroll_tow_entries (
    id TEXT PRIMARY KEY,
    week_start TEXT NOT NULL,
    driver_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    entry_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payroll_tow_week_idx ON payroll_tow_entries (week_start, driver_id)`,
  `CREATE TABLE IF NOT EXISTS payroll_requests (
    id TEXT PRIMARY KEY,
    submitter TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    type TEXT NOT NULL,
    driver_id TEXT NOT NULL DEFAULT '',
    employee_id TEXT NOT NULL DEFAULT '',
    week_start TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    resolution_note TEXT NOT NULL DEFAULT '',
    links_json TEXT NOT NULL DEFAULT '[]',
    notification_status TEXT NOT NULL DEFAULT 'pending',
    notification_error TEXT NOT NULL DEFAULT '',
    notification_attempts INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS payroll_requests_status_idx ON payroll_requests (status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS payroll_request_files (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    r2_key TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payroll_request_files_request_idx ON payroll_request_files (request_id)`,
  `CREATE TABLE IF NOT EXISTS payroll_employee_cash (
    employee_id TEXT PRIMARY KEY,
    default_cash_pay REAL NOT NULL DEFAULT 0,
    cash_needed_threshold REAL,
    cash_mode TEXT NOT NULL DEFAULT 'split',
    updated_at TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS payroll_week_cash (
    week_start TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    cash_pay REAL,
    check_pay REAL NOT NULL DEFAULT 0,
    gross_pay REAL NOT NULL DEFAULT 0,
    cash_needed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (week_start, employee_id)
  )`,
  // Writer schedule inbox (same definition as app/tech-board/schedule-requests.ts and drizzle/0005).
  `CREATE TABLE IF NOT EXISTS board_schedule_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    submitter TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'writer',
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    done_by TEXT NOT NULL DEFAULT '',
    done_at TEXT
  )`,
];

const ALTER_STATEMENTS = [
  `ALTER TABLE reader_status ADD COLUMN version TEXT DEFAULT ''`,
  `ALTER TABLE reader_status ADD COLUMN build_hash TEXT DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN tekmetric_label_status TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN tekmetric_label_target TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN tekmetric_label_error TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN tekmetric_label_updated_at TEXT`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN tekmetric_label_job_id INTEGER`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN current_label TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN current_label_read_at TEXT`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN current_label_source TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN estimate_gp_per_hour REAL`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN estimate_gp_read_at TEXT`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN queue_origin TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ro_verification_cycles ADD COLUMN first_seen_at TEXT`,
];

/**
 * Columns the payroll code reads. An older production table is left in place by
 * CREATE TABLE IF NOT EXISTS, so each missing column is added. NOT NULL columns
 * need a default or SQLite refuses the ALTER when rows already exist.
 */
const PAYROLL_ADD_COLUMNS: Array<{ table: string; column: string; definition: string }> = [
  { table: "payroll_week_inputs", column: "inputs_json", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_week_inputs", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_shop_financials", column: "end_date", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_shop_financials", column: "source", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_shop_financials", column: "profit_sales", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_shop_financials", column: "parts_other", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_shop_financials", column: "sublet", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_shop_financials", column: "parts_cost", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_shop_financials", column: "fees_cost", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_shop_financials", column: "detail_json", definition: "TEXT NOT NULL DEFAULT '{}'" },
  { table: "payroll_shop_financials", column: "captured_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_local_auth", column: "pin_salt", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_local_auth", column: "pin_hash", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_local_auth", column: "pin_iterations", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "payroll_local_auth", column: "bot_key_hash", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_local_auth", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_pin_guard", column: "failures", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "payroll_pin_guard", column: "locked_until", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_pin_guard", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_settings", column: "settings_json", definition: "TEXT NOT NULL DEFAULT '{}'" },
  { table: "payroll_settings", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "actor", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "source", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "action", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "week_start", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "employee", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_audit", column: "detail_json", definition: "TEXT NOT NULL DEFAULT '{}'" },
  { table: "payroll_tow_entries", column: "week_start", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_tow_entries", column: "driver_id", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_tow_entries", column: "batch_id", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_tow_entries", column: "entry_json", definition: "TEXT NOT NULL DEFAULT '{}'" },
  { table: "payroll_tow_entries", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "submitter", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "created_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "type", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "driver_id", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "employee_id", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "week_start", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "text", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "status", definition: "TEXT NOT NULL DEFAULT 'new'" },
  { table: "payroll_requests", column: "resolution_note", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "links_json", definition: "TEXT NOT NULL DEFAULT '[]'" },
  { table: "payroll_requests", column: "notification_status", definition: "TEXT NOT NULL DEFAULT 'pending'" },
  { table: "payroll_requests", column: "notification_error", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_requests", column: "notification_attempts", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "payroll_request_files", column: "request_id", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_request_files", column: "filename", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_request_files", column: "content_type", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_request_files", column: "size", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "payroll_request_files", column: "r2_key", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_employee_cash", column: "default_cash_pay", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_employee_cash", column: "cash_needed_threshold", definition: "REAL" },
  { table: "payroll_employee_cash", column: "cash_mode", definition: "TEXT NOT NULL DEFAULT 'split'" },
  { table: "payroll_employee_cash", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_week_cash", column: "employee_id", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "payroll_week_cash", column: "cash_pay", definition: "REAL" },
  { table: "payroll_week_cash", column: "check_pay", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_week_cash", column: "gross_pay", definition: "REAL NOT NULL DEFAULT 0" },
  { table: "payroll_week_cash", column: "cash_needed", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "payroll_week_cash", column: "updated_at", definition: "TEXT NOT NULL DEFAULT ''" },
];

const schemaJobs = new WeakMap<object, Promise<void>>();

function isBenignSchemaError(error: unknown): boolean {
  const message = errorText(error).toLowerCase();
  return /already exists|duplicate column|duplicate column name/.test(message);
}

function isIndexStatement(sql: string): boolean {
  return /^\s*CREATE\s+INDEX\b/i.test(sql);
}

export function requireD1(database: unknown): D1Database {
  if (!database || typeof (database as D1Database).prepare !== "function") {
    throw new Error(
      "D1 binding `DB` is unavailable. After the Sites→Worker cutover the dashboard expects wrangler.toml binding DB; a missing or renamed database makes reader writes crash.",
    );
  }
  return database as D1Database;
}

async function runOne(database: D1Database, sql: string): Promise<void> {
  try {
    await database.prepare(sql).run();
  } catch (error) {
    if (isD1QuotaError(error)) throw error;
    if (isBenignSchemaError(error)) return;
    if (isIndexStatement(sql)) return;
    throw new Error(`Schema statement failed: ${sql.split("\n")[0].slice(0, 80)} → ${errorText(error)}`, {
      cause: error,
    });
  }
}

async function execOrRun(database: D1Database, statements: string[]): Promise<void> {
  if (statements.length === 0) return;
  if (typeof database.exec === "function") {
    try {
      await database.exec(`${statements.map((sql) => sql.trim().replace(/;+$/, "")).join(";\n")};`);
      return;
    } catch (error) {
      if (isD1QuotaError(error)) throw error;
      if (statements.length === 1 && (isBenignSchemaError(error) || isIndexStatement(statements[0]))) return;
    }
  }
  for (const sql of statements) {
    await runOne(database, sql);
  }
}

async function applyKnownAlters(database: D1Database): Promise<void> {
  for (const sql of ALTER_STATEMENTS) {
    try {
      await database.prepare(sql).run();
    } catch (error) {
      if (isD1QuotaError(error)) throw error;
      if (isBenignSchemaError(error) || errorText(error).toLowerCase().includes("no such table")) continue;
      throw new Error(`Column migration failed: ${errorText(error)}`, { cause: error });
    }
  }
}

async function tableColumns(database: D1Database, table: string): Promise<Set<string> | null> {
  const info = await database.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  const rows = info.results ?? [];
  if (rows.length === 0) return null;
  return new Set(rows.map((row) => String(row.name)));
}

/** Fill columns that CREATE TABLE IF NOT EXISTS will not add to an existing payroll table. */
async function addMissingPayrollColumns(database: D1Database): Promise<void> {
  const tables = [...new Set(PAYROLL_ADD_COLUMNS.map((item) => item.table))];
  for (const table of tables) {
    let names: Set<string> | null;
    try {
      names = await tableColumns(database, table);
    } catch (error) {
      if (isD1QuotaError(error)) throw error;
      if (errorText(error).toLowerCase().includes("no such table")) continue;
      throw new Error(`Column migration failed: ${errorText(error)}`, { cause: error });
    }
    if (!names) continue;
    for (const column of PAYROLL_ADD_COLUMNS.filter((item) => item.table === table)) {
      if (names.has(column.column)) continue;
      try {
        await database.prepare(`ALTER TABLE ${table} ADD COLUMN ${column.column} ${column.definition}`).run();
        names.add(column.column);
      } catch (error) {
        if (isD1QuotaError(error)) throw error;
        if (isBenignSchemaError(error)) continue;
        throw new Error(`Column migration failed: ${errorText(error)}`, { cause: error });
      }
    }
  }
}

async function applySchema(database: D1Database): Promise<void> {
  const tables = TABLE_STATEMENTS.filter((sql) => !isIndexStatement(sql));
  const indexes = TABLE_STATEMENTS.filter((sql) => isIndexStatement(sql));
  // Tables, then known additive columns, then indexes. Not one D1 batch(): a
  // failed CREATE INDEX would roll back new tables. Payroll column checks run
  // once per isolate (schemaJobs), not on every request.
  await execOrRun(database, tables);
  await applyKnownAlters(database);
  await addMissingPayrollColumns(database);
  await execOrRun(database, indexes);
}

export async function ensureSchema(database: D1Database | null | undefined): Promise<void> {
  const db = requireD1(database);
  const existing = schemaJobs.get(db as object);
  if (existing) return existing;
  const pending = applySchema(db).catch((error) => {
    // Quota exhaustion will not recover until midnight UTC / a paid plan.
    // Keep the rejected promise so later requests do not re-run 40 DDL statements.
    if (!isD1QuotaError(error)) schemaJobs.delete(db as object);
    throw error;
  });
  schemaJobs.set(db as object, pending);
  return pending;
}
