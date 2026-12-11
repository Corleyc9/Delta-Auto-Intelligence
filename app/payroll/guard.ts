import { ensureSchema } from "@/db/ensure-schema";
import { runtimeEnv } from "@/app/lib/runtime";
import { requirePayroll } from "@/app/payroll-auth";
import { cfoActor, payrollBotAuth, uiActor, type PayrollActor } from "./access.ts";
import { readLocalAuth, type Sql } from "./store.ts";

export async function openDb() {
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  return { env, db: env.DB as Sql };
}

export async function guardBot(request: Request): Promise<{ error: Response } | { db: Sql; env: Record<string, unknown>; actor: PayrollActor }> {
  const { env, db } = await openDb();
  const denied = await payrollBotAuth(request.headers.get("authorization"), env.PAYROLL_BOT_KEY, (await readLocalAuth(db)).botKeyHash);
  if (denied) return { error: denied };
  return { db, env, actor: cfoActor() };
}

export async function guardUi(name = ""): Promise<{ error: Response } | { db: Sql; env: Record<string, unknown>; actor: PayrollActor }> {
  const denied = await requirePayroll();
  if (denied) return { error: denied };
  const { env, db } = await openDb();
  return { db, env, actor: uiActor(name) };
}

export function weekParam(url: URL, fallback: string) {
  return url.searchParams.get("week") || url.searchParams.get("weekStart") || url.searchParams.get("week_start") || fallback;
}

/** Vinext turns an uncaught route error into an empty 500. Bot callers need JSON. */
export function botFailure(error: unknown): Response {
  const message = error instanceof Error && error.message.trim() ? error.message.trim() : "Payroll bot request failed.";
  return Response.json({ error: message }, { status: 500, headers: { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" } });
}
