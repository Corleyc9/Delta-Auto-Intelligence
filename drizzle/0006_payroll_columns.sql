-- Older payroll tables stay in place when CREATE TABLE IF NOT EXISTS runs.
-- ensureSchema checks PRAGMA table_info and skips a column that already exists.
-- Running this file twice fails on the second ALTER; the Worker path does not.
ALTER TABLE payroll_week_inputs ADD COLUMN inputs_json TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_week_inputs ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN end_date TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN source TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN profit_sales REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN parts_other REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN sublet REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN parts_cost REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN fees_cost REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN detail_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE payroll_shop_financials ADD COLUMN captured_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_local_auth ADD COLUMN pin_salt TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_local_auth ADD COLUMN pin_hash TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_local_auth ADD COLUMN pin_iterations INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_local_auth ADD COLUMN bot_key_hash TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_local_auth ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_pin_guard ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_pin_guard ADD COLUMN locked_until TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_pin_guard ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_settings ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE payroll_settings ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN actor TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN source TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN action TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN week_start TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN employee TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_audit ADD COLUMN detail_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE payroll_tow_entries ADD COLUMN week_start TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_tow_entries ADD COLUMN driver_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_tow_entries ADD COLUMN batch_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_tow_entries ADD COLUMN entry_json TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE payroll_tow_entries ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN submitter TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN type TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN driver_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN employee_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN week_start TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN text TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'new';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN resolution_note TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN notification_status TEXT NOT NULL DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN notification_error TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_requests ADD COLUMN notification_attempts INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_request_files ADD COLUMN request_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_request_files ADD COLUMN filename TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_request_files ADD COLUMN content_type TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_request_files ADD COLUMN size INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_request_files ADD COLUMN r2_key TEXT NOT NULL DEFAULT '';
