import { requireApiUser } from "@/app/chatgpt-auth";
import { ensureSchema } from "@/db/ensure-schema";
import { runtimeEnv } from "@/app/lib/runtime";
import { clearPayrollCookie, payrollAuthorized, payrollCookie, payrollSigningKey } from "@/app/payroll-auth";
import { configuredPin, hashPin, pinAttempt, verifyPin, verifyStoredPin, type PinGuard } from "@/app/payroll/pin";
import { audit, readLocalAuth, writeStoredPin, type Sql } from "@/app/payroll/store";
import { uiActor } from "@/app/payroll/access";

const noStore = { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" };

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
  if (dashboard instanceof Response) return withNoStore(dashboard);
  const signing = await payrollSigningKey();
  if (signing.source === "none") return Response.json({ configured: false, source: "create", authenticated: false }, { headers: noStore });
  const { env } = await runtimeEnv();
  await ensureSchema(env.DB);
  const state = await guardRow(env.DB as Sql);
  const locked = state.lockedUntil > Date.now();
  return Response.json({
    configured: true,
    source: signing.source,
    authenticated: await payrollAuthorized(),
    lockedUntil: locked ? new Date(state.lockedUntil).toISOString() : null,
  }, { headers: noStore });
}

function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("CDN-Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function acceptPin(db: Sql, supplied: string, signing: { key: string; source: "secret" | "stored" | "none" }): Promise<boolean> {
  if (signing.source === "secret") return verifyPin(supplied, signing.key);
  const stored = await readLocalAuth(db);
  return verifyStoredPin(supplied, stored.pinSalt, stored.pinHash, stored.pinIterations);
}

export async function POST(request: Request) {
  const dashboard = await requireApiUser();
  if (dashboard instanceof Response) return dashboard;
  const { env } = await runtimeEnv();
  try {
    await ensureSchema(env.DB);
  } catch (error) {
    return Response.json({ error: pinFailureText(error) }, { status: 500, headers: noStore });
  }
  const db = env.DB as Sql;
  let body: { pin?: string; confirm?: string; current?: string; action?: string };
  try {
    body = await request.json() as { pin?: string; confirm?: string; current?: string; action?: string };
  } catch {
    return Response.json({ error: "The PIN request was not valid JSON." }, { status: 400, headers: noStore });
  }
  const signing = await payrollSigningKey();
  const action = String(body.action || "login");

  if (action === "create") {
    if (signing.source === "secret") return Response.json({ error: "The payroll PIN is set on the Worker." }, { status: 409 });
    if (signing.source === "stored") return Response.json({ error: "A payroll PIN is already saved." }, { status: 409 });
    const pin = configuredPin(body.pin);
    const confirm = configuredPin(body.confirm);
    if (!pin || pin !== confirm || String(body.pin) !== String(body.confirm)) return Response.json({ error: "Enter the same 4 to 8 digit PIN twice." }, { status: 400 });
    try {
      const hashed = await hashPin(pin);
      await writeStoredPin(db, hashed.salt, hashed.hash, hashed.iterations);
      await audit(db, uiActor(), "payroll_pin_created", "", "", {}).catch(() => undefined);
      return Response.json({ ok: true }, { headers: { ...noStore, "Set-Cookie": await payrollSessionCookieFor(hashed.hash) } });
    } catch (error) {
      return Response.json({ error: pinFailureText(error) }, { status: 500, headers: noStore });
    }
  }

  if (action === "change") {
    if (signing.source === "secret") return Response.json({ error: "The payroll PIN is set on the Worker." }, { status: 409 });
    if (signing.source !== "stored" || !(await payrollAuthorized())) return Response.json({ error: "Payroll PIN required" }, { status: 401 });
    const now = Date.now();
    const current = await guardRow(db);
    if (current.lockedUntil > now) return Response.json({ error: "Too many attempts. Payroll is locked for 15 minutes.", lockedUntil: new Date(current.lockedUntil).toISOString() }, { status: 429 });
    const result = pinAttempt(current, now, await acceptPin(db, String(body.current ?? ""), signing));
    await saveGuard(db, result.state);
    if (result.status !== "ok") {
      if (result.state.lockedUntil > now) return Response.json({ error: "Too many attempts. Payroll is locked for 15 minutes.", lockedUntil: new Date(result.state.lockedUntil).toISOString() }, { status: 429 });
      const left = 5 - result.state.failures;
      return Response.json({ error: left > 0 ? `Incorrect PIN. ${left} attempts left.` : "Incorrect PIN." }, { status: 401 });
    }
    const pin = configuredPin(body.pin);
    const confirm = configuredPin(body.confirm);
    if (!pin || pin !== confirm || String(body.pin) !== String(body.confirm)) return Response.json({ error: "Enter the same 4 to 8 digit PIN twice." }, { status: 400 });
    try {
      const hashed = await hashPin(pin);
      await writeStoredPin(db, hashed.salt, hashed.hash, hashed.iterations);
      await audit(db, uiActor(), "payroll_pin_changed", "", "", {}).catch(() => undefined);
      return Response.json({ ok: true }, { headers: { ...noStore, "Set-Cookie": await payrollSessionCookieFor(hashed.hash) } });
    } catch (error) {
      return Response.json({ error: pinFailureText(error) }, { status: 500, headers: noStore });
    }
  }

  if (signing.source === "none") return Response.json({ error: "Create your payroll PIN", source: "create" }, { status: 409, headers: noStore });
  const now = Date.now();
  const current = await guardRow(db);
  if (current.lockedUntil > now) {
    return Response.json({ error: "Too many attempts. Payroll is locked for 15 minutes.", lockedUntil: new Date(current.lockedUntil).toISOString() }, { status: 429 });
  }
  const result = pinAttempt(current, now, await acceptPin(db, String(body.pin ?? ""), signing));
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

function pinFailureText(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return message.trim() || "Could not save the PIN.";
}

async function payrollSessionCookieFor(key: string) {
  const { payrollSessionCookie } = await import("@/app/payroll/pin");
  return payrollSessionCookie(key);
}

export async function DELETE() {
  const dashboard = await requireApiUser();
  if (dashboard instanceof Response) return dashboard;
  return Response.json({ ok: true }, { headers: { "Set-Cookie": clearPayrollCookie() } });
}
