/** Payroll PIN. Pure (no Cloudflare imports) so the lockout rules are unit-testable. The PIN value is never logged. */

export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;
export const PIN_SESSION_MS = 12 * 60 * 60 * 1000;
export const PIN_COOKIE = "delta_payroll_session";

export type PinGuard = { failures: number; lockedUntil: number };

export function configuredPin(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return /^\d{4,8}$/.test(text) ? text : "";
}

/** Constant-time compare. Length differences do not return early. */
export function timingSafeEqual(left: string, right: string): boolean {
  const length = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  return difference === 0;
}

export function verifyPin(supplied: string, secret: string): boolean {
  return timingSafeEqual(String(supplied ?? ""), String(secret ?? "")) && /^\d{4,8}$/.test(String(supplied ?? ""));
}

export function pinAttempt(state: PinGuard, now: number, ok: boolean): { state: PinGuard; status: "ok" | "locked" | "failed" } {
  if (state.lockedUntil > now) return { state, status: "locked" };
  if (ok) return { state: { failures: 0, lockedUntil: 0 }, status: "ok" };
  const failures = state.failures + 1;
  if (failures >= PIN_MAX_ATTEMPTS) return { state: { failures: 0, lockedUntil: now + PIN_LOCK_MS }, status: "failed" };
  return { state: { failures, lockedUntil: 0 }, status: "failed" };
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signed), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readCookie(header: string | null): string {
  for (const part of String(header || "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === PIN_COOKIE) return rest.join("=");
  }
  return "";
}

export async function payrollSessionCookie(pin: string, now = Date.now()): Promise<string> {
  const expires = String(now + PIN_SESSION_MS);
  const signature = await hmac(pin, expires);
  return `${PIN_COOKIE}=${expires}.${signature}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${PIN_SESSION_MS / 1000}`;
}

export function clearPayrollSessionCookie(): string {
  return `${PIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export async function payrollSessionValid(cookieHeader: string | null, pin: string, now = Date.now()): Promise<boolean> {
  const [expires, signature] = readCookie(cookieHeader).split(".");
  if (!expires || !signature || Number(expires) < now || !configuredPin(pin)) return false;
  return timingSafeEqual(signature, await hmac(pin, expires));
}
