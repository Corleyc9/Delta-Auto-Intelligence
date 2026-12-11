import { requireApiUser } from "@/app/chatgpt-auth";
import { r2Bucket } from "@/app/lib/r2";
import { runtimeEnv } from "@/app/lib/runtime";
import {
  deleteLotWalkPhoto,
  getLotWalkPhoto,
  photoFileResponse,
  readStoredPhoto,
  updateLotWalkPhotoCaption,
  type LotWalkPhotoBucket,
} from "@/app/lib/lot-walk-photos";
import { ensureSchema } from "@/db/ensure-schema";

async function photoIdFrom(params: Promise<{ photoId: string }>) {
  const { photoId } = await params;
  if (!/^\d+$/.test(photoId)) return 0;
  const id = Number(photoId);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ photoId: string }> },
) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  const id = await photoIdFrom(params);
  const photo = id ? await getLotWalkPhoto(env.DB, id) : null;
  if (!photo) return Response.json({ error: "That picture was not found." }, { status: 404 });
  const bucket = r2Bucket(env as Record<string, unknown>) as LotWalkPhotoBucket | undefined;
  const bytes = await readStoredPhoto(bucket, photo.fileKey);
  if (!bytes) return Response.json({ error: "That picture is missing from storage." }, { status: 404 });
  return photoFileResponse(photo, bytes);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ photoId: string }> },
) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  const id = await photoIdFrom(params);
  if (!id) return Response.json({ error: "That picture was not found." }, { status: 404 });
  return deleteLotWalkPhoto(env.DB, r2Bucket(env as Record<string, unknown>) as LotWalkPhotoBucket | undefined, id);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ photoId: string }> },
) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const env = await runtimeEnv();
  await ensureSchema(env.DB);
  const id = await photoIdFrom(params);
  if (!id) return Response.json({ error: "That picture was not found." }, { status: 404 });
  const body = await request.json().catch(() => null) as { caption?: unknown } | null;
  if (!body || typeof body !== "object" || Array.isArray(body) || !("caption" in body)) {
    return Response.json({ error: "Type a note, or leave it blank to clear it." }, { status: 400 });
  }
  return updateLotWalkPhotoCaption(env.DB, id, body.caption === null || body.caption === undefined ? "" : String(body.caption));
}
