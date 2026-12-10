import { requireApiUser } from "@/app/chatgpt-auth";
import { ensureSchema } from "@/db/ensure-schema";
import { runtimeEnv } from "@/app/lib/runtime";
import { clearPayrollCookie, payrollConfigured, payrollCookie, payrollAuthorized } from "@/app/payroll-auth";
import { configuredPin, pinAttempt, verifyPin, type PinGuard } from "@/app/payroll/pin";
import { audit, type Sql } from "@/app/payroll/store";
import { uiActor } from "@/app/payroll/access";

async function guardRow(db: Sql): Promise<PinGuard> {
  const row = await db.prepare(`SELECT failures, locked_until FROM payroll_pin_guard WHERE id = 1`).bind().first<{ failures: number; locked_until: string }>();
  return { failures: Number(row?.failures) || 0, lockedUntil: Date.parse(String(row?.locked_until || "")) || 0 };
}

async function saveGuard(db: Sql, state: PinGuard) {
  const locked = state.lockedUntil ? new Date(state.lockedUntil).toISOString() : "";
  await db.prepare(
    `INSERT INTO payroll_pin_guard (id, failures, locked_until, updated_at) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until, updated_at = excluded.updated_at`,
  ).bind(state.failures, locked, new Date().toISOString()).run();
}

export async function GET() {
  const dashboard = await requireApiUser();
  if (dashboard instanceof Response) return dashboard;
  const configured = await payrollConfigured();
  if (!configured) return Response.json({ configured: false, authenticated: false, error: "Payroll PIN not set up" });
  const { env } = await runtimeEnv();
  await ensureSchema(env.DB);
  const state = await guardRow(env.DB);
  const locked = state.lockedUntil > Date.now();
  return Response.json({
    configured: true,
    authenticated: await payrollAuthorized(),
    lockedUntil: locked ? new Date(state.lockedUntil).toISOString() : null,
  });
}

export async function POST(request: Request) {
  const dashboard = await requireApiUser();
  if (dashboard instanceof Response) return dashboard;
  const { env } = await runtimeEnv();
  const pin = configuredPin(env.PAYROLL_PIN);
  if (!pin) return Response.json({ error: "Payroll PIN not set up" }, { status: 503 });
  await ensureSchema(env.DB);
  const db = env.DB as Sql;
  const body = await request.json() as { pin?: string };
  const now = Date.now();
  const current = await guardRow(db);
  if (current.lockedUntil > now) {
    return Response.json({ error: "Too many attempts. Payroll is locked for 15 minutes.", lockedUntil: new Date(current.lockedUntil).toISOString() }, { status: 429 });
  }
  const result = pinAttempt(current, now, verifyPin(String(body.pin ?? ""), pin));
  await saveGuard(db, result.state);
  if (result.state.lockedUntil > now) {
    return Response.json({ error: "Too many attempts. Payroll is locked for 15 minutes.", lockedUntil: new Date(result.state.lockedUntil).toISOString() }, { status: 429 });
  }
  if (result.status !== "ok") {
    const left = 5 - result.state.failures;
    return Response.json({ error: left > 0 ? `Incorrect PIN. ${left} attempts left.` : "Incorrect PIN." }, { status: 401 });
  }
  await audit(db, uiActor(), "payroll_unlock", "", "", {});
  return Response.json({ ok: true }, { headers: { "Set-Cookie": await payrollCookie() } });
}

export async function DELETE() {
  const dashboard = await requireApiUser();
  if (dashboard instanceof Response) return dashboard;
  return Response.json({ ok: true }, { headers: { "Set-Cookie": clearPayrollCookie() } });
}
