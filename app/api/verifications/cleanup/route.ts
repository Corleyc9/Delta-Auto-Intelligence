import { requireApiUser } from "@/app/chatgpt-auth";
import { botAuth } from "@/app/lib/bot-auth";
import { runtimeEnv } from "@/app/lib/runtime";
import { runVerifyCleanup } from "@/app/lib/verify-cleanup";
import { ensureSchema } from "@/db/ensure-schema";

/**
 * Clear pending Verify cycles whose current Tekmetric label is confirmed and is not Verify.
 * Idempotent. Auth: dashboard login, or Authorization: Bearer $TECH_BOARD_BOT_KEY.
 * Does not call Tekmetric. ROs with no confirmed label are skipped and counted.
 *
 * The shop reader also runs this after each ticket audit and after each label-confirmation batch.
 * POST again anytime; already-cleared rows stay cleared. lowGpFlagged is every auto-cleared
 * RO whose note records low GP/hr, including earlier runs.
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
  await ensureSchema(env.DB);
  try {
    const report = await runVerifyCleanup(env.DB);
    return Response.json(report);
  } catch (error) {
    console.error("verify cleanup failed", error instanceof Error ? error.message : "error");
    return Response.json({ error: "Verify cleanup could not finish" }, { status: 500 });
  }
}
