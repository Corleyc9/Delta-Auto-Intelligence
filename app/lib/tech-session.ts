// Tech PIN sessions. Pure Web Crypto (no Cloudflare imports) so the gate is unit-testable.
// PINs are stored only as PBKDF2-SHA256 hashes with a per-tech random salt.

export const TECH_COOKIE = "delta_tech_session";
/** Shared shop login. Personal sign-ins last longer and slide on each visit. */
export const TECH_SESSION_SECONDS = 12 * 60 * 60;
export const PERSONAL_TECH_SESSION_SECONDS = 30 * 24 * 60 * 60;
export function techSessionSeconds(role: "personal" | "shared" = "personal") {
  return role === "shared" ? TECH_SESSION_SECONDS : PERSONAL_TECH_SESSION_SECONDS;
}
export const PIN_ITERATIONS = 100_000;
/** Shared shop-schedule login. The secret itself is only the Worker secret TECH_SCHEDULE_PIN. */
export const SHARED_TECH_USERNAME = "tech";
export const TECH_SCHEDULE_PIN_ENV = "TECH_SCHEDULE_PIN";
const enc = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes as ArrayBuffer), (b) => b.toString(16).padStart(2, "0")).join("");

export function validPin(pin: unknown) { return /^\d{4,8}$/.test(String(pin ?? "")); }

export function isSharedTechUsername(value: unknown) {
  return String(value ?? "").trim().toLowerCase() === SHARED_TECH_USERNAME;
}

/** 4–8 digit shop PIN from the Worker secret. Empty when unset or not a PIN, so nothing is ever hardcoded. */
export function schedulePinFrom(env: Record<string, unknown>) {
  const pin = typeof env[TECH_SCHEDULE_PIN_ENV] === "string" ? env[TECH_SCHEDULE_PIN_ENV].trim() : "";
  return validPin(pin) ? pin : "";
}

/**
 * Installed-app launch (Add to Home Screen). iOS reports navigator.standalone;
 * other browsers report display-mode standalone or fullscreen.
 */
export function isStandaloneLaunch(standalone: boolean | undefined, displayMode = "") {
  return Boolean(standalone) || displayMode === "standalone" || displayMode === "fullscreen";
}

/** Personal PIN sessions may update their own jobs and send suggestions. The shared shop login may not. Bay Scan stays for both. */
export function techWriteAllowed(action: unknown, role: "personal" | "shared" = "personal") {
  const name = String(action || "");
  if (name === "login" || name === "logout" || name === "bayscan-scan-request") return true;
  if (role === "shared") return false;
  return name === "update" || name === "suggest";
}

/**
 * Shop login check. An env PIN wins when it matches. Otherwise a salted hash stored by a writer matches.
 * Returns which source matched, or null. Never returns the PIN.
 */
export async function sharedPinMatches(pin: string, row: { salt?: string; pin_hash?: string; iterations?: number } | null, envPin: string) {
  if (envPin && validPin(pin) && timingSafeEqual(pin, envPin)) return "env" as const;
  const hash = String(row?.pin_hash || "");
  const salt = String(row?.salt || "");
  if (!validPin(pin) || !hash || hash === "env" || !salt || salt === "env") return null;
  const digest = await hashPin(pin, salt, Number(row?.iterations) || PIN_ITERATIONS);
  return timingSafeEqual(digest, hash) ? "stored" as const : null;
}

export function storedShopPin(row: { salt?: string; pin_hash?: string } | null) {
  const hash = String(row?.pin_hash || "");
  const salt = String(row?.salt || "");
  return Boolean(hash && hash !== "env" && salt && salt !== "env");
}

/** Changes when TECH_SCHEDULE_PIN changes, so old shop sessions stop working. Not the PIN itself. */
export async function sharedTechVersion(pin: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(`tech-schedule:${pin}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode("shared-tech"))).slice(0, 16);
}

export function newSalt() { return hex(crypto.getRandomValues(new Uint8Array(16))); }

export async function hashPin(pin: string, salt: string, iterations = PIN_ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations }, key, 256);
  return hex(bits);
}

export function timingSafeEqual(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(`tech-session:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}

const b64 = (value: string) => btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (value: string) => atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4));

/**
 * `version` = the tech's PIN row updated_at, so changing/clearing a PIN signs every old session out.
 * Shared shop sessions pass role "shared"; the version is sharedTechVersion, not a database row.
 * SameSite=Lax so iOS keeps the cookie when the home-screen icon opens the app (Strict is dropped on that launch).
 */
export async function createTechCookie(secret: string, initials: string, version: string, now = Date.now(), role: "personal" | "shared" = "personal") {
  const seconds = techSessionSeconds(role);
  const payload = role === "shared"
    ? { t: initials, v: version, exp: now + seconds * 1000, role }
    : { t: initials, v: version, exp: now + seconds * 1000 };
  const encoded = b64(JSON.stringify(payload));
  return `${TECH_COOKIE}=${encoded}.${await hmac(secret, encoded)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
}
export const clearTechCookie = () => `${TECH_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function cookieFrom(header: string | null, name: string) {
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

export async function readTechSession(cookieHeader: string | null, secret: string, now = Date.now()): Promise<{ initials: string; version: string; role?: "shared" } | null> {
  if (!secret) return null;
  const [encoded, sig] = cookieFrom(cookieHeader, TECH_COOKIE).split(".");
  if (!encoded || !sig || !timingSafeEqual(sig, await hmac(secret, encoded))) return null;
  try {
    const payload = JSON.parse(unb64(encoded)) as { t?: string; v?: string; exp?: number; role?: string };
    if (!payload.t || !payload.exp || payload.exp < now) return null;
    if (payload.role === "shared") return { initials: payload.t, version: String(payload.v || ""), role: "shared" as const };
    return { initials: payload.t, version: String(payload.v || "") };
  } catch { return null; }
}

/** Paths a tech session may reach: the /tech page, its API, and static build assets. Nothing else. */
export function techPathAllowed(pathname: string) {
  if (pathname === "/tech" || pathname === "/tech/" || pathname === "/api/tech" || pathname.startsWith("/api/tech/")) return true;
  if (pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/assets/") || pathname.startsWith("/_vinext/") || pathname.startsWith("/icons/")) return true;
  return /^\/[\w./-]+\.(js|mjs|css|png|svg|ico|webmanifest|woff2?|map|json|txt)$/.test(pathname) && !pathname.includes("..");
}

/**
 * Server gate (worker entry): a request carrying a valid tech session and no valid writer session
 * can only reach techPathAllowed() paths. APIs get 403, pages are sent to /tech.
 */
export async function techGate(request: Request, secret: string, hasWriterSession: (cookieHeader: string | null) => Promise<boolean>) {
  const cookie = request.headers.get("cookie");
  if (!cookie || !cookie.includes(`${TECH_COOKIE}=`)) return null;
  const session = await readTechSession(cookie, secret);
  if (!session || await hasWriterSession(cookie)) return null;
  const { pathname } = new URL(request.url);
  if (techPathAllowed(pathname)) return null;
  if (pathname.startsWith("/api/")) return Response.json({ error: "Tech sessions can only use /tech" }, { status: 403 });
  return new Response(null, { status: 303, headers: { Location: "/tech" } });
}

/** Same check as app/chatgpt-auth.ts sharedUser(): a valid, unexpired delta_dashboard_session cookie. */
export async function writerSessionValid(cookieHeader: string | null, sessionSecret: string, now = Date.now()) {
  if (!sessionSecret) return false;
  const [encoded, sig] = cookieFrom(cookieHeader, "delta_dashboard_session").split(".");
  if (!encoded || !sig) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(sessionSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  if (!timingSafeEqual(sig, hex(await crypto.subtle.sign("HMAC", key, enc.encode(encoded))))) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(unb64(encoded), (c) => c.charCodeAt(0)))) as { username?: string; expiresAt?: number };
    return payload.username === "delta" && Boolean(payload.expiresAt && payload.expiresAt > now);
  } catch { return false; }
}

export function sessionSecretFrom(env: Record<string, unknown>) {
  const password = typeof env.DASHBOARD_PASSWORD === "string" ? env.DASHBOARD_PASSWORD : "";
  return typeof env.DASHBOARD_SESSION_SECRET === "string" && env.DASHBOARD_SESSION_SECRET ? env.DASHBOARD_SESSION_SECRET : password;
}
