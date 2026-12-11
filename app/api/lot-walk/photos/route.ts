import { requireApiUser } from "@/app/chatgpt-auth";
import { LOT_WALK_PHOTO_MAX_BYTES } from "@/app/lib/lot-walk-photo-limits";
import { cleanPhotoFilename, saveLotWalkPhoto, type LotWalkPhotoBucket } from "@/app/lib/lot-walk-photos";
import { r2Bucket } from "@/app/lib/r2";
import { runtimeEnv } from "@/app/lib/runtime";
import { ensureSchema } from "@/db/ensure-schema";

function requestedAuditId(request: Request): number | null | "invalid" {
  const raw = new URL(request.url).searchParams.get("auditId") || "";
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) return "invalid";
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : "invalid";
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  const auditId = requestedAuditId(request);
  if (auditId === "invalid") {
    return Response.json({ error: "Choose a lot walk before adding pictures." }, { status: 400 });
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > LOT_WALK_PHOTO_MAX_BYTES) {
    return Response.json({ error: "That picture is too large. Use the lot walk page so it can be resized first." }, { status: 413 });
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  return saveLotWalkPhoto({
    db: env.DB,
    bucket: r2Bucket(env as Record<string, unknown>) as LotWalkPhotoBucket | undefined,
    auditId,
    filename: cleanPhotoFilename(request.headers.get("x-lot-walk-filename") || ""),
    bytes,
  });
}
