import { guardUi } from "@/app/payroll/guard";
import { hashBotKey, randomBotKey } from "@/app/payroll/pin";
import { audit, readLocalAuth, writeBotKeyHash } from "@/app/payroll/store";

export async function GET() {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const auth = await readLocalAuth(guard.db);
  return Response.json({ connected: Boolean(auth.botKeyHash) });
}

export async function POST() {
  const guard = await guardUi();
  if ("error" in guard) return guard.error;
  const previous = await readLocalAuth(guard.db);
  const key = randomBotKey();
  await writeBotKeyHash(guard.db, await hashBotKey(key));
  await audit(guard.db, guard.actor, previous.botKeyHash ? "bot_key_regenerated" : "bot_key_created", "", "", {});
  return Response.json({ key, connected: true, replaced: Boolean(previous.botKeyHash) });
}
