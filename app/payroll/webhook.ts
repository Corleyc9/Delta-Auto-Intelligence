import { hmacSha256Hex } from "../lib/crypto.ts";

export async function signPayrollBody(secret: string, body: string): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, body)}`;
}

const DELAYS = [0, 400, 1200, 3000];

/** POST the JSON body. Retries with backoff. The signature covers the exact bytes. */
export async function notifyCfo(url: string, secret: string, body: string): Promise<{ ok: boolean; attempts: number; error: string; status: "sent" | "failed" | "not_configured" }> {
  if (!url) return { ok: false, attempts: 0, error: "PAYROLL_CFO_WEBHOOK_URL is not set", status: "not_configured" };
  if (!secret) return { ok: false, attempts: 0, error: "PAYROLL_CFO_WEBHOOK_SECRET is not set", status: "failed" };
  const signature = await signPayrollBody(secret, body);
  let error = "";
  for (let attempt = 0; attempt < DELAYS.length; attempt += 1) {
    if (DELAYS[attempt]) await new Promise((resolve) => setTimeout(resolve, DELAYS[attempt]));
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Payroll-Signature": signature },
        body,
      });
      if (response.ok) return { ok: true, attempts: attempt + 1, error: "", status: "sent" };
      error = `HTTP ${response.status}`;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Webhook request failed";
    }
  }
  return { ok: false, attempts: DELAYS.length, error, status: "failed" };
}
