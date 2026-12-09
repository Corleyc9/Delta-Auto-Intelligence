import { requireApiUser } from "@/app/chatgpt-auth";
import { botAuth } from "@/app/lib/bot-auth";
import { runtimeEnv } from "@/app/lib/runtime";
import { keepCreatedSinceDay, runVerifyCleanup, runVerifyReset } from "@/app/lib/verify-cleanup";
import { ensureSchema } from "@/db/ensure-schema";

/**
 * Two clears, both idempotent. Auth: dashboard login, or Authorization: Bearer $TECH_BOARD_BOT_KEY.
 * Does not call Tekmetric.
 *
 * No body, or a body without mode "reset": close pending cycles whose current Tekmetric label
 * is confirmed and is not an incoming Verify label. Unconfirmed labels are skipped.
 *
 * {"mode":"reset","keepCreatedSince":"2026-12-06"}: close pending cycles first seen before that
 * Central day unless the current label is a confirmed incoming Verify label. The cutoff is stored
 * so an older not-graded cycle does not rejoin. Already-cleared rows stay cleared.
 */
export async function POST(request: Request) {
  const env = await runtimeEnv();
  const authorization = request.headers.get("authorization");
  if (authorization) {
    const denied = botAuth(authorization, env.TECH_BOARD_BOT_KEY);
    if (denied) return denied;
  } else {
    const auth = await requireApiUser();
    if (auth instanceof Response) return auth;
  }
  const raw = await request.text();
  let body: { mode?: unknown; keepCreatedSince?: unknown } | null = null;
  if (raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as { mode?: unknown; keepCreatedSince?: unknown };
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return Response.json({ error: "Invalid cleanup request" }, { status: 400 });
      }
      body = parsed;
    } catch {
      return Response.json({ error: "Invalid cleanup request" }, { status: 400 });
    }
  }
  await ensureSchema(env.DB);
  try {
    if (body?.mode === "reset") {
      const keepCreatedSince = keepCreatedSinceDay(body.keepCreatedSince);
      if (!keepCreatedSince) {
        return Response.json({ error: "keepCreatedSince must be YYYY-MM-DD" }, { status: 400 });
      }
      return Response.json(await runVerifyReset(env.DB, keepCreatedSince));
    }
    if (body?.mode != null) {
      return Response.json({ error: "Unknown cleanup mode" }, { status: 400 });
    }
    return Response.json(await runVerifyCleanup(env.DB));
  } catch (error) {
    console.error("verify cleanup failed", error instanceof Error ? error.message : "error");
    return Response.json({ error: "Verify cleanup could not finish" }, { status: 500 });
  }
}
