// v1.6.53: pictures on a lot walk. Bytes live in the existing R2 bucket.
// Callers run ensureSchema once per isolate; this module only reads and writes rows.
import {
  LOT_WALK_PHOTO_CAPTION_MAX,
  LOT_WALK_PHOTO_MAX_BYTES,
  LOT_WALK_PHOTO_MAX_PER_WALK,
} from "./lot-walk-photo-limits.ts";

export type LotWalkPhoto = {
  id: number;
  auditId: number;
  filename: string;
  contentType: string;
  size: number;
  caption: string;
  createdAt: string;
};

export type StoredLotWalkPhoto = LotWalkPhoto & { fileKey: string };

type Statement = {
  bind(...args: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ meta?: { last_row_id?: number | bigint } }>;
};

export type LotWalkSql = {
  prepare(query: string): Statement;
};

export type LotWalkPhotoBucket = {
  put?: (key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) => Promise<unknown>;
  get?: (key: string) => Promise<{
    body?: ReadableStream | null;
    httpMetadata?: { contentType?: string };
    arrayBuffer?: () => Promise<ArrayBuffer>;
  } | null>;
  delete?: (key: string) => Promise<unknown>;
};

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function sniffPhotoType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "" {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.byteLength >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  if (
    bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  return "";
}

export function cleanPhotoFilename(name: string) {
  let decoded = String(name || "");
  try { decoded = decodeURIComponent(decoded); } catch { /* already decoded, or a literal % */ }
  const trimmed = decoded.replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  const base = (trimmed.split(/[/\\]/).pop() || "").replace(/^\.+$/, "").trim();
  return base.slice(0, 180) || "lot-walk-photo.jpg";
}

export function cleanPhotoCaption(value: unknown) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, LOT_WALK_PHOTO_CAPTION_MAX);
}

export function parseLotWalkResult(value: unknown): { summary?: Record<string, unknown> } | null {
  if (value === null || value === undefined || value === "") return null;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" ? parsed as { summary?: Record<string, unknown> } : null;
  } catch {
    return null;
  }
}

export function toLotWalkAudit(row: Record<string, unknown>, photos: LotWalkPhoto[]) {
  return {
    id: Number(row.id),
    status: row.status,
    videoFilename: String(row.video_filename || ""),
    videoSize: Number(row.video_size || 0),
    summary: parseLotWalkResult(row.result_json)?.summary ?? null,
    errorDetail: row.error_detail ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    photos,
    photoCount: photos.length,
  };
}

function presentPhoto(row: Record<string, unknown>): LotWalkPhoto {
  return {
    id: Number(row.id),
    auditId: Number(row.audit_id),
    filename: String(row.filename || ""),
    contentType: String(row.content_type || "image/jpeg"),
    size: Number(row.size || 0),
    caption: String(row.caption || ""),
    createdAt: String(row.created_at || ""),
  };
}

function storedPhoto(row: Record<string, unknown> | null): StoredLotWalkPhoto | null {
  if (!row) return null;
  return { ...presentPhoto(row), fileKey: String(row.file_key || "") };
}

/** Photos for the walks already loaded. One indexed read, no file bytes. */
export async function listLotWalkPhotos(db: LotWalkSql, auditIds: number[]) {
  const ids = [...new Set(auditIds.map((id) => Math.floor(Number(id))).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 50);
  const grouped = new Map<number, LotWalkPhoto[]>();
  for (const id of ids) grouped.set(id, []);
  if (!ids.length) return grouped;
  const marks = ids.map(() => "?").join(", ");
  const rows = await db.prepare(
    `SELECT id, audit_id, filename, content_type, size, caption, created_at
     FROM lot_walk_photos WHERE audit_id IN (${marks}) ORDER BY id ASC`,
  ).bind(...ids).all<Record<string, unknown>>();
  for (const row of rows.results ?? []) {
    const photo = presentPhoto(row);
    grouped.get(photo.auditId)?.push(photo);
  }
  return grouped;
}

export async function getLotWalkPhoto(db: LotWalkSql, id: number) {
  if (!Number.isInteger(id) || id < 1) return null;
  const row = await db.prepare(
    `SELECT id, audit_id, file_key, filename, content_type, size, caption, created_at
     FROM lot_walk_photos WHERE id = ?`,
  ).bind(id).first<Record<string, unknown>>();
  return storedPhoto(row);
}

async function countPhotos(db: LotWalkSql, auditId: number) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM lot_walk_photos WHERE audit_id = ?`).bind(auditId).first<{ n: number }>();
  return Number(row?.n || 0);
}

async function removeWalkIfEmpty(db: LotWalkSql, auditId: number) {
  if (await countPhotos(db, auditId) > 0) return;
  const row = await db.prepare(`SELECT video_key, video_size FROM lot_walk_audits WHERE id = ?`).bind(auditId).first<{ video_key: string; video_size: number }>();
  if (!row || String(row.video_key || "") !== "" || Number(row.video_size || 0) !== 0) return;
  await db.prepare(`DELETE FROM lot_walk_audits WHERE id = ? AND video_key = '' AND video_size = 0`).bind(auditId).run();
}

function extensionFor(type: string) {
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  return "jpg";
}

function tooLarge() {
  return Response.json({ error: "That picture is too large. Use the lot walk page so it can be resized first." }, { status: 413 });
}

function notPicture() {
  return Response.json({ error: "That file isn't a picture. Choose a JPEG, PNG, or WebP." }, { status: 400 });
}

export async function saveLotWalkPhoto(input: {
  db: LotWalkSql;
  bucket: LotWalkPhotoBucket | null | undefined;
  auditId: number | null;
  filename: string;
  bytes: Uint8Array;
}) {
  const { db, bytes } = input;
  const bucket = input.bucket;
  if (!bucket?.put) return Response.json({ error: "Picture storage is not configured yet." }, { status: 503 });
  if (!bytes.byteLength) return Response.json({ error: "No picture data received." }, { status: 400 });
  if (bytes.byteLength > LOT_WALK_PHOTO_MAX_BYTES) return tooLarge();
  const contentType = sniffPhotoType(bytes);
  if (!PHOTO_TYPES.has(contentType)) return notPicture();

  const now = new Date().toISOString();
  let auditId = input.auditId;
  let createdWalk = false;
  if (auditId === null) {
    const inserted = await db.prepare(
      `INSERT INTO lot_walk_audits (status, video_key, video_filename, video_size, created_at, updated_at)
       VALUES ('uploaded', '', '', 0, ?, ?)`,
    ).bind(now, now).run();
    auditId = Number(inserted?.meta?.last_row_id || 0);
    if (!auditId) return Response.json({ error: "The lot walk could not be saved. Try again." }, { status: 500 });
    createdWalk = true;
  } else {
    const existing = await db.prepare(`SELECT id FROM lot_walk_audits WHERE id = ?`).bind(auditId).first<{ id: number }>();
    if (!existing) return Response.json({ error: "That lot walk was not found." }, { status: 404 });
  }

  if (await countPhotos(db, auditId) >= LOT_WALK_PHOTO_MAX_PER_WALK) {
    if (createdWalk) await removeWalkIfEmpty(db, auditId);
    return Response.json({
      error: `This lot walk already has ${LOT_WALK_PHOTO_MAX_PER_WALK} pictures. Start a new walk for more.`,
    }, { status: 400 });
  }

  const filename = cleanPhotoFilename(input.filename);
  const key = `lot-walks/photos/${auditId}/${crypto.randomUUID()}.${extensionFor(contentType)}`;
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType } });
  } catch (error) {
    console.error("lot walk photo upload failed", error);
    if (createdWalk) await removeWalkIfEmpty(db, auditId);
    return Response.json({ error: "Picture storage is unavailable. Try again." }, { status: 503 });
  }

  let id = 0;
  try {
    const inserted = await db.prepare(
      `INSERT INTO lot_walk_photos (audit_id, file_key, filename, content_type, size, caption, created_at)
       VALUES (?, ?, ?, ?, ?, '', ?)`,
    ).bind(auditId, key, filename, contentType, bytes.byteLength, now).run();
    id = Number(inserted?.meta?.last_row_id || 0);
  } catch (error) {
    console.error("lot walk photo insert failed", error);
    await bucket.delete?.(key).catch((deleteError) => console.error("lot walk photo cleanup failed", deleteError));
    if (createdWalk) await removeWalkIfEmpty(db, auditId);
    return Response.json({ error: "The picture could not be saved. Try again." }, { status: 500 });
  }
  if (!id) {
    const row = await db.prepare(`SELECT id FROM lot_walk_photos WHERE file_key = ?`).bind(key).first<{ id: number }>();
    id = Number(row?.id || 0);
  }
  if (!id) {
    await bucket.delete?.(key).catch((deleteError) => console.error("lot walk photo cleanup failed", deleteError));
    if (createdWalk) await removeWalkIfEmpty(db, auditId);
    return Response.json({ error: "The picture could not be saved. Try again." }, { status: 500 });
  }
  await db.prepare(`UPDATE lot_walk_audits SET updated_at = ? WHERE id = ?`).bind(now, auditId).run();
  const photo: LotWalkPhoto = { id, auditId, filename, contentType, size: bytes.byteLength, caption: "", createdAt: now };
  return Response.json({ ok: true, createdWalk, auditId, photo }, { status: 201 });
}

export async function readStoredPhoto(bucket: LotWalkPhotoBucket | null | undefined, key: string) {
  if (!bucket?.get || !key) return null;
  try {
    const object = await bucket.get(key);
    if (!object) return null;
    const bytes = typeof object.arrayBuffer === "function"
      ? new Uint8Array(await object.arrayBuffer())
      : object.body
        ? new Uint8Array(await new Response(object.body).arrayBuffer())
        : null;
    if (!bytes?.byteLength) return null;
    return bytes;
  } catch (error) {
    console.error("lot walk photo read failed", error);
    return null;
  }
}

export function photoFileResponse(photo: StoredLotWalkPhoto, bytes: Uint8Array) {
  const filename = cleanPhotoFilename(photo.filename).replace(/"/g, "");
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "content-type": PHOTO_TYPES.has(photo.contentType) ? photo.contentType : "application/octet-stream",
      "content-disposition": `inline; filename="${filename}"`,
      "cache-control": "private, no-cache",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function updateLotWalkPhotoCaption(db: LotWalkSql, id: number, caption: string) {
  const photo = await getLotWalkPhoto(db, id);
  if (!photo) return Response.json({ error: "That picture was not found." }, { status: 404 });
  const next = cleanPhotoCaption(caption);
  await db.prepare(`UPDATE lot_walk_photos SET caption = ? WHERE id = ?`).bind(next, id).run();
  return Response.json({
    ok: true,
    photo: {
      id: photo.id,
      auditId: photo.auditId,
      filename: photo.filename,
      contentType: photo.contentType,
      size: photo.size,
      caption: next,
      createdAt: photo.createdAt,
    },
  });
}

export async function deleteLotWalkPhoto(db: LotWalkSql, bucket: LotWalkPhotoBucket | null | undefined, id: number) {
  const photo = await getLotWalkPhoto(db, id);
  if (!photo) return Response.json({ error: "That picture was not found." }, { status: 404 });
  if (!bucket?.delete) return Response.json({ error: "Picture storage is not configured yet." }, { status: 503 });
  try {
    await bucket.delete(photo.fileKey);
  } catch (error) {
    console.error("lot walk photo delete failed", error);
    return Response.json({ error: "The picture could not be removed. Try again." }, { status: 503 });
  }
  await db.prepare(`DELETE FROM lot_walk_photos WHERE id = ?`).bind(id).run();
  return Response.json({ ok: true });
}
