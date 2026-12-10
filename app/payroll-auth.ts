import { headers } from "next/headers";
import { requireApiUser } from "@/app/chatgpt-auth";
import { clearPayrollSessionCookie, configuredPin, payrollSessionCookie, payrollSessionValid } from "@/app/payroll/pin";

async function payrollPin(): Promise<string> {
  try {
    const { env } = await import("cloudflare:workers");
    return configuredPin((env as Record<string, unknown>).PAYROLL_PIN);
  } catch {
    return "";
  }
}

export async function payrollConfigured() {
  return Boolean(await payrollPin());
}

export async function payrollAuthorized() {
  const pin = await payrollPin();
  if (!pin) return false;
  return payrollSessionValid((await headers()).get("cookie"), pin);
}

export async function payrollCookie() {
  const pin = await payrollPin();
  return payrollSessionCookie(pin);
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
