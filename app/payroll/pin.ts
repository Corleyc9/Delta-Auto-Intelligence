/** Payroll PIN. Pure (no Cloudflare imports) so the lockout rules are unit-testable. The PIN value is never logged. */

export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;
export const PIN_SESSION_MS = 12 * 60 * 60 * 1000;
export const PIN_COOKIE = "delta_payroll_session";

export type PinGuard = { failures: number; lockedUntil: number };

export const PIN_STATUS_TIMEOUT_MS = 8000;

/**
 * Status check request. Do not set a Cache-Control request header or cache: "no-store".
 * The service worker replays GET /api requests with fetch(request), and Safari never
 * settles that replay, so the PIN screen stays on "Checking access" with no network entry.
 * The response itself is Cache-Control: no-store. The query string bypasses an old cached GET.
 */
export function payrollSessionRequest(now = Date.now()): { url: string; init: RequestInit } {
  return { url: `/api/payroll/session?_=${now}`, init: { credentials: "same-origin" } };
}

export function pinStatusTimeout(ms = PIN_STATUS_TIMEOUT_MS): { promise: Promise<never>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return { promise, cancel: () => { if (timer) clearTimeout(timer); } };
}

/** What the payroll gate should show after GET /api/payroll/session. A failed check is not an enter-PIN screen. */
export function pinScreenForStatus(status: number, data: { configured?: boolean; source?: string; authenticated?: boolean } | null): "create" | "enter" | "ready" | "error" {
  if (status < 200 || status >= 300 || !data) return "error";
  if (!data.configured || data.source === "create") return "create";
  return data.authenticated ? "ready" : "enter";
}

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
  if (!expires || !signature || Number(expires) < now || !pin) return false;
  return timingSafeEqual(signature, await hmac(pin, expires));
}

/**
 * Workers Free allows 10ms of CPU. PBKDF2-SHA256 at 100,000 iterations takes
 * about 20–30ms, and Cloudflare replaces that request with an HTML Error 1102
 * page the keypad cannot read. Counts above 100,000 also throw NotSupportedError.
 * 10,000 iterations is about 2ms. Never ask for more than the platform cap.
 */
export const PIN_HASH_ITERATIONS = 10_000;
export const PIN_HASH_ITERATION_CAP = 100_000;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesFromHex(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

export function pinSaveError(status: number, body: string): string {
  const trimmed = body.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
      const message = typeof parsed.error === "string" ? parsed.error : typeof parsed.message === "string" ? parsed.message : "";
      if (message.trim()) return message.trim();
    } catch { /* HTML or plain text from the Worker */ }
    const plain = trimmed.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (plain) return plain.slice(0, 180);
  }
  return `Could not save the PIN (${status}).`;
}

/** Salted PBKDF2 hash. The PIN itself is not returned. */
export async function hashPin(pin: string, iterations = PIN_HASH_ITERATIONS): Promise<{ salt: string; hash: string; iterations: number }> {
  const rounds = Math.min(Math.max(1, Math.floor(iterations)), PIN_HASH_ITERATION_CAP);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: rounds, hash: "SHA-256" }, key, 256);
  return { salt: hex(salt), hash: hex(new Uint8Array(bits)), iterations: rounds };
}

export async function verifyStoredPin(pin: string, salt: string, hash: string, iterations: number): Promise<boolean> {
  if (!configuredPin(pin) || !salt || !hash || iterations < 1) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: bytesFromHex(salt), iterations, hash: "SHA-256" }, key, 256);
  return timingSafeEqual(hex(new Uint8Array(bits)), hash);
}

export function randomBotKey(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashBotKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return hex(new Uint8Array(digest));
}

/** Secret wins when it matches. A stored hash matches the SHA-256 of the presented key. */
export async function authorizeBotKey(presented: string, secret: string, storedHash: string): Promise<"missing" | "ok" | "invalid"> {
  const envKey = secret.trim();
  const stored = storedHash.trim();
  if (!envKey && !stored) return "missing";
  const token = presented.trim();
  const secretOk = Boolean(envKey) && timingSafeEqual(token, envKey);
  const storedOk = Boolean(stored && token) && timingSafeEqual(await hashBotKey(token), stored);
  return secretOk || storedOk ? "ok" : "invalid";
}
