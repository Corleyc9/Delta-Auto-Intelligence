import { authorizeBotKey } from "./pin.ts";

export const PAYROLL_BOT_KEY = "PAYROLL_BOT_KEY";

/** Bearer auth for Cfo. 503 until a Worker secret or a stored key exists. 401 when the key is wrong. */
export async function payrollBotAuth(authorization: string | null, secret: unknown, storedHash = ""): Promise<Response | null> {
  const key = typeof secret === "string" ? secret : "";
  const match = String(authorization || "").match(/^Bearer\s+(.+)$/i);
  const decision = await authorizeBotKey(match?.[1] || "", key, storedHash);
  if (decision === "missing") return Response.json({ error: "Payroll bot API is disabled (PAYROLL_BOT_KEY is not set)" }, { status: 503 });
  if (decision === "invalid") return Response.json({ error: "Invalid payroll bot key" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  return null;
}

export type PayrollActor = { source: "cfo" | "ui" | "reader"; actor: string; name: string };

export const cfoActor = (): PayrollActor => ({ source: "cfo", actor: "Cfo bot", name: "Cfo" });
export const uiActor = (name = ""): PayrollActor => ({ source: "ui", actor: "UI user", name });
export const readerActor = (): PayrollActor => ({ source: "reader", actor: "Shop reader", name: "Shop reader" });
