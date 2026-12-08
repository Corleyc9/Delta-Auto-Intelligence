import { botAuth } from "@/app/lib/bot-auth";
import { buildBotPulse, loadBotPulse } from "@/app/lib/bot-pulse";
import { dashboardRanges } from "@/app/lib/calendar";
import { runtimeEnv } from "@/app/lib/runtime";
import { APP_VERSION } from "@/app/lib/version";

// Read-only shop pulse for the GM assistant. Same bearer key as the Tech Board bot.
// Selects stored dashboard rows only. Does not write or claim jobs.
export async function GET(request: Request) {
  const env = await runtimeEnv().catch(() => ({} as Record<string, unknown>));
  const denied = botAuth(request.headers.get("authorization"), env.TECH_BOARD_BOT_KEY);
  if (denied) return denied;
  try {
    const ranges = dashboardRanges();
    const loaded = await loadBotPulse(env.DB, ranges.today, ranges.month.start);
    const pulse = buildBotPulse({ today: ranges.today, week: ranges.thisWeek, ...loaded });
    return Response.json({ version: APP_VERSION, ...pulse }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("bot pulse failed");
    return Response.json({ error: "Shop pulse could not be read" }, { status: 500 });
  }
}
