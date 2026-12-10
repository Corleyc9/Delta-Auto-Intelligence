import { headers } from "next/headers";
import { requireApiUser } from "@/app/chatgpt-auth";
import { ensureSchema } from "@/db/ensure-schema";
import { clearPayrollSessionCookie, configuredPin, payrollSessionCookie, payrollSessionValid } from "@/app/payroll/pin";
import { readLocalAuth, type Sql } from "@/app/payroll/store";

async function workerEnv(): Promise<Record<string, unknown> | null> {
  try {
    const { env } = await import("cloudflare:workers");
    return env as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The Worker secret wins. Otherwise the cookie is signed with the stored PIN hash. */
export async function payrollSigningKey(): Promise<{ key: string; source: "secret" | "stored" | "none" }> {
  const env = await workerEnv();
  const secret = configuredPin(env?.PAYROLL_PIN);
  if (secret) return { key: secret, source: "secret" };
  if (!env?.DB) return { key: "", source: "none" };
  await ensureSchema(env.DB);
  const stored = await readLocalAuth(env.DB as Sql);
  if (stored.pinHash) return { key: stored.pinHash, source: "stored" };
  return { key: "", source: "none" };
}

export async function payrollConfigured() {
  return (await payrollSigningKey()).source !== "none";
}

export async function payrollAuthorized() {
  const signing = await payrollSigningKey();
  if (!signing.key) return false;
  return payrollSessionValid((await headers()).get("cookie"), signing.key);
}

export async function payrollCookie() {
  const signing = await payrollSigningKey();
  return payrollSessionCookie(signing.key);
}

export function clearPayrollCookie() {
  return clearPayrollSessionCookie();
}

/** Dashboard login plus the payroll PIN cookie. Bot and reader routes do not use this. */
export async function requirePayroll() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (!(await payrollConfigured())) {
    return Response.json({ error: "Payroll PIN not set up" }, { status: 503 });
  }
  if (!(await payrollAuthorized())) {
    return Response.json({ error: "Payroll PIN required" }, { status: 401 });
  }
  return null;
}
