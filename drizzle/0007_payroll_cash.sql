-- Cash pay settings and the weekly cash split. ensureSchema adds a missing column
-- after checking PRAGMA table_info, so a second run does not fail.
CREATE TABLE IF NOT EXISTS payroll_employee_cash (
	employee_id TEXT PRIMARY KEY,
	default_cash_pay REAL NOT NULL DEFAULT 0,
	cash_needed_threshold REAL,
	cash_mode TEXT NOT NULL DEFAULT 'split',
	updated_at TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payroll_week_cash (
	week_start TEXT NOT NULL,
	employee_id TEXT NOT NULL,
	cash_pay REAL,
	check_pay REAL NOT NULL DEFAULT 0,
	gross_pay REAL NOT NULL DEFAULT 0,
	cash_needed INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (week_start, employee_id)
);
--> statement-breakpoint
ALTER TABLE payroll_employee_cash ADD COLUMN default_cash_pay REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_employee_cash ADD COLUMN cash_needed_threshold REAL;
--> statement-breakpoint
ALTER TABLE payroll_employee_cash ADD COLUMN cash_mode TEXT NOT NULL DEFAULT 'split';
--> statement-breakpoint
ALTER TABLE payroll_employee_cash ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_week_cash ADD COLUMN employee_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE payroll_week_cash ADD COLUMN cash_pay REAL;
--> statement-breakpoint
ALTER TABLE payroll_week_cash ADD COLUMN check_pay REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_week_cash ADD COLUMN gross_pay REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_week_cash ADD COLUMN cash_needed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE payroll_week_cash ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
