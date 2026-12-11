import { requireApiUser } from "@/app/chatgpt-auth";
import { ensureSchema } from "@/db/ensure-schema";
import { listLotWalkPhotos, parseLotWalkResult } from "@/app/lib/lot-walk-photos";
import { runtimeEnv } from "@/app/lib/runtime";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser();
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const env = await runtimeEnv();
  await ensureSchema(env.DB);

  const row = await env.DB.prepare(`
    SELECT id, status, video_filename, video_size, result_json, error_detail, created_at, updated_at
    FROM lot_walk_audits WHERE id = ?
  `).bind(id).first<Record<string, unknown>>();

  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  const photos = (await listLotWalkPhotos(env.DB, [Number(row.id)])).get(Number(row.id)) ?? [];

  return Response.json({
    id: row.id,
    status: row.status,
    videoFilename: row.video_filename,
    videoSize: row.video_size,
    result: parseLotWalkResult(row.result_json),
    errorDetail: row.error_detail,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    photos,
    photoCount: photos.length,
  });
}
