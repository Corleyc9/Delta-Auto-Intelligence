// v1.6.53: pictures on a lot walk, stored in the existing R2 bucket.
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureSchema } from "../db/ensure-schema.ts";
import { APP_VERSION } from "../app/lib/version.ts";
import { LOT_WALK_PHOTO_MAX_BYTES, LOT_WALK_PHOTO_MAX_PER_WALK } from "../app/lib/lot-walk-photo-limits.ts";
import { cleanPhotoCaption, cleanPhotoFilename, sniffPhotoType } from "../app/lib/lot-walk-photos.ts";
import { fitPhotoSize } from "../app/lib/lot-walk-image.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9, 1, 2, 3, 4]);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3]);
const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

function memoryDb(sqlite = new DatabaseSync(":memory:")) {
  const bound = (statement, args) => ({
    async first() {
      return statement.get(...args) ?? null;
    },
    async all() {
      return { results: statement.all(...args) };
    },
    async run() {
      const result = statement.run(...args);
      return { success: true, meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid) } };
    },
  });
  return {
    sqlite,
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return { ...bound(statement, []), bind(...args) { return bound(statement, args); } };
    },
    async exec(sql) {
      sqlite.exec(sql);
    },
  };
}

function memoryBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, value, options) {
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType || "" });
      return { size: bytes.byteLength };
    },
    async get(key) {
      const hit = objects.get(key);
      if (!hit) return null;
      return {
        body: new Blob([hit.bytes]).stream(),
        httpMetadata: { contentType: hit.contentType },
        async arrayBuffer() { return hit.bytes.buffer.slice(hit.bytes.byteOffset, hit.bytes.byteOffset + hit.bytes.byteLength); },
      };
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

function columnNames(sqlite, table) {
  return sqlite.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

test("build is v1.6.53 or later", () => {
  assert.match(APP_VERSION, /^v1\.6\.(5[3-9]|[6-9]\d)$/);
});

test("a phone photo is scaled down on the long edge and names stay safe", () => {
  assert.deepEqual(fitPhotoSize(4000, 3000), { width: 2048, height: 1536 });
  assert.deepEqual(fitPhotoSize(3000, 4000), { width: 1536, height: 2048 });
  assert.deepEqual(fitPhotoSize(8000, 1000), { width: 2048, height: 256 });
  assert.deepEqual(fitPhotoSize(1200, 800), { width: 1200, height: 800 });
  assert.deepEqual(fitPhotoSize(0, -4), { width: 1, height: 1 });
  assert.ok(Math.max(fitPhotoSize(9000, 10).width, fitPhotoSize(9000, 10).height) <= 2048);
  assert.equal(sniffPhotoType(jpeg), "image/jpeg");
  assert.equal(sniffPhotoType(png), "image/png");
  assert.equal(sniffPhotoType(webp), "image/webp");
  assert.equal(sniffPhotoType(Uint8Array.from([0x47, 0x49, 0x46, 0x38])), "");
  assert.equal(cleanPhotoFilename("..%2F..%2Fsecret.jpg"), "secret.jpg");
  assert.equal(cleanPhotoFilename("100%25.jpg"), "100%.jpg");
  assert.equal(cleanPhotoFilename("100%.jpg"), "100%.jpg");
  assert.equal(cleanPhotoCaption("  Silver   F-150 \n plate "), "Silver F-150 plate");
  assert.equal(cleanPhotoCaption("a".repeat(200)).length, 120);
});

test("ensureSchema adds lot walk pictures without rewriting an existing walk", async () => {
  const fresh = memoryDb();
  await ensureSchema(fresh);
  await ensureSchema(fresh);
  assert.ok(columnNames(fresh.sqlite, "lot_walk_photos").includes("file_key"));
  assert.ok(columnNames(fresh.sqlite, "lot_walk_photos").includes("caption"));
  const index = fresh.sqlite.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'lot_walk_photos_audit_idx'`,
  ).get();
  assert.equal(index.name, "lot_walk_photos_audit_idx");
  fresh.sqlite.prepare(
    `INSERT INTO lot_walk_photos (audit_id, file_key, filename, content_type, size, caption, created_at)
     VALUES (1, 'keep', 'a.jpg', 'image/jpeg', 4, '', '2026-12-11T00:00:00Z')`,
  ).run();
  await ensureSchema(fresh);
  assert.equal(fresh.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_photos`).get().n, 1);

  const older = memoryDb();
  older.sqlite.exec(`
    CREATE TABLE lot_walk_audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'uploaded',
      video_key TEXT NOT NULL,
      video_filename TEXT NOT NULL,
      video_size INTEGER NOT NULL DEFAULT 0,
      result_json TEXT,
      error_detail TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO lot_walk_audits (status, video_key, video_filename, video_size, created_at, updated_at)
    VALUES ('uploaded', 'lot-walks/old.mp4', 'walk.mp4', 10, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
  `);
  await ensureSchema(older);
  assert.equal(older.sqlite.prepare(`SELECT video_filename FROM lot_walk_audits`).get().video_filename, "walk.mp4");
  assert.equal(older.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_photos`).get().n, 0);
  assert.equal(columnNames(older.sqlite, "lot_walk_audits").includes("video_key"), true);
});

test("lot walk picture routes stay behind the dashboard login and the existing bucket", () => {
  const photos = readFileSync(join(root, "app/api/lot-walk/photos/route.ts"), "utf8");
  const one = readFileSync(join(root, "app/api/lot-walk/photos/[photoId]/route.ts"), "utf8");
  const page = readFileSync(join(root, "app/page.tsx"), "utf8");
  const view = readFileSync(join(root, "app/components/views/LotWalkView.tsx"), "utf8");
  const image = readFileSync(join(root, "app/lib/lot-walk-image.ts"), "utf8");
  const lib = readFileSync(join(root, "app/lib/lot-walk-photos.ts"), "utf8");
  for (const source of [photos, one]) {
    assert.ok(source.indexOf("requireApiUser") >= 0);
    assert.ok(source.indexOf("ensureSchema") > source.indexOf("requireApiUser"));
    assert.doesNotMatch(source, /CREATE\s+TABLE|ALTER\s+TABLE/);
  }
  assert.match(photos, /r2Bucket/);
  assert.match(one, /export async function GET/);
  assert.match(one, /export async function DELETE/);
  assert.match(one, /export async function PATCH/);
  assert.match(lib, /WHERE audit_id IN/);
  assert.doesNotMatch(lib, /file_key[\s\S]{0,80}SELECT id, audit_id, filename/);
  assert.match(page, /compressLotWalkPhoto/);
  assert.match(page, /uploadLotWalkPhotoFile/);
  assert.match(image, /toBlob/);
  assert.match(image, /XMLHttpRequest/);
  assert.match(view, /capture \? "environment"/);
  assert.match(view, /accept="image\/\*,\.heic,\.heif"/);
  assert.match(view, /multiple=\{multiple\}/);
  assert.match(view, /data-testid="lot-walk-photos"/);
});

const db = memoryDb();
const bucket = memoryBucket();
globalThis.__payrollRuntimeEnv = { DB: db, BUCKET: bucket };
register(pathToFileURL(join(root, "tests/module-hooks.mjs")), {
  parentURL: import.meta.url,
  data: { root },
});

test("picture upload, list, fetch, note, and delete", async () => {
  const photosRoute = await import("../app/api/lot-walk/photos/route.ts");
  const photoRoute = await import("../app/api/lot-walk/photos/[photoId]/route.ts");
  const listRoute = await import("../app/api/lot-walk/route.ts");
  const detailRoute = await import("../app/api/lot-walk/[id]/route.ts");
  const videoRoute = await import("../app/api/lot-walk/[id]/video/route.ts");

  const postPhoto = (bytes, { auditId, filename, type } = {}) => {
    const url = new URL("https://deltaintelligence.cc/api/lot-walk/photos");
    if (auditId) url.searchParams.set("auditId", String(auditId));
    return photosRoute.POST(new Request(url, {
      method: "POST",
      headers: {
        "content-type": type || "image/jpeg",
        "x-lot-walk-filename": filename || "lot.jpg",
      },
      body: bytes,
    }));
  };
  const photoParams = (id) => ({ params: Promise.resolve({ photoId: String(id) }) });
  const walkParams = (id) => ({ params: Promise.resolve({ id: String(id) }) });

  const empty = await listRoute.GET();
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json()).audits, []);

  const junk = await postPhoto(Uint8Array.from([1, 2, 3, 4]), { filename: "notes.txt" });
  assert.equal(junk.status, 400);
  assert.match((await junk.json()).error, /isn't a picture/);
  assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_audits`).get().n, 0);
  assert.equal(bucket.objects.size, 0);

  const invalid = await postPhoto(jpeg, { auditId: "abc" });
  assert.equal(invalid.status, 400);
  const missing = await postPhoto(jpeg, { auditId: 999 });
  assert.equal(missing.status, 404);
  assert.equal(bucket.objects.size, 0);

  const first = await postPhoto(jpeg, { filename: encodeURIComponent("../../secret.jpg") });
  const firstBody = await first.json();
  assert.equal(first.status, 201, JSON.stringify(firstBody));
  assert.equal(firstBody.createdWalk, true);
  assert.equal(firstBody.photo.filename, "secret.jpg");
  assert.equal(firstBody.photo.caption, "");
  const walkA = firstBody.auditId;
  const key = db.sqlite.prepare(`SELECT file_key FROM lot_walk_photos WHERE id = ?`).get(firstBody.photo.id).file_key;
  assert.match(key, new RegExp(`^lot-walks/photos/${walkA}/[0-9a-f-]+\\.jpg$`));

  const image = await photoRoute.GET(new Request(`https://deltaintelligence.cc/api/lot-walk/photos/${firstBody.photo.id}`), photoParams(firstBody.photo.id));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.match(image.headers.get("content-disposition") || "", /inline; filename="secret\.jpg"/);
  assert.equal(image.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), jpeg);

  const second = await postPhoto(jpeg, { auditId: walkA, filename: "100%25.jpg", type: "image/png" });
  const secondBody = await second.json();
  assert.equal(second.status, 201, JSON.stringify(secondBody));
  assert.equal(secondBody.createdWalk, false);
  assert.equal(secondBody.auditId, walkA);
  assert.equal(secondBody.photo.filename, "100%.jpg");
  assert.equal(secondBody.photo.contentType, "image/jpeg");

  const third = await postPhoto(webp, { auditId: walkA, filename: "plate.webp" });
  const thirdBody = await third.json();
  assert.equal(third.status, 201, JSON.stringify(thirdBody));
  assert.equal(thirdBody.photo.contentType, "image/webp");
  const webpImage = await photoRoute.GET(new Request("https://deltaintelligence.cc/api/lot-walk/photos/webp"), photoParams(thirdBody.photo.id));
  assert.equal(webpImage.headers.get("content-type"), "image/webp");

  const noted = await photoRoute.PATCH(new Request(`https://deltaintelligence.cc/api/lot-walk/photos/${firstBody.photo.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ caption: "  Silver   F-150 \n" + "x".repeat(200) }),
  }), photoParams(firstBody.photo.id));
  const notedBody = await noted.json();
  assert.equal(noted.status, 200, JSON.stringify(notedBody));
  assert.equal(notedBody.photo.caption.length, 120);
  assert.match(notedBody.photo.caption, /^Silver F-150 /);
  assert.equal("fileKey" in notedBody.photo, false);
  assert.equal("file_key" in notedBody.photo, false);

  const blank = await photoRoute.PATCH(new Request("https://deltaintelligence.cc/api/lot-walk/photos/1", {
    method: "PATCH",
    body: "null",
    headers: { "content-type": "application/json" },
  }), photoParams(firstBody.photo.id));
  assert.equal(blank.status, 400);

  const other = await postPhoto(png, { filename: "other.png" });
  const otherBody = await other.json();
  assert.equal(other.status, 201);
  assert.notEqual(otherBody.auditId, walkA);
  const walkB = otherBody.auditId;

  db.sqlite.prepare(`UPDATE lot_walk_audits SET result_json = '{' WHERE id = ?`).run(walkA);
  const listed = await (await listRoute.GET()).json();
  assert.equal(listed.audits.length, 2);
  const listedA = listed.audits.find((audit) => audit.id === walkA);
  const listedB = listed.audits.find((audit) => audit.id === walkB);
  assert.equal(listedA.photoCount, 3);
  assert.equal(listedA.summary, null);
  assert.equal(listedA.videoFilename, "");
  assert.deepEqual(listedA.photos.map((photo) => photo.id), [firstBody.photo.id, secondBody.photo.id, thirdBody.photo.id]);
  assert.equal(listedB.photos.length, 1);
  assert.equal(listedB.photos[0].contentType, "image/png");
  const packed = JSON.stringify(listed);
  assert.equal(packed.includes("file_key"), false);
  assert.equal(packed.includes("fileKey"), false);
  assert.equal(packed.includes(key), false);

  const detail = await (await detailRoute.GET(new Request(`https://deltaintelligence.cc/api/lot-walk/${walkA}`), walkParams(walkA))).json();
  assert.equal(detail.result, null);
  assert.equal(detail.photoCount, 3);
  assert.equal(detail.photos[0].caption, notedBody.photo.caption);

  const video = await videoRoute.GET(new Request(`https://deltaintelligence.cc/api/lot-walk/${walkB}/video`), walkParams(walkB));
  assert.equal(video.status, 404);
  assert.match((await video.json()).error, /pictures, not a video/);

  const insert = db.sqlite.prepare(
    `INSERT INTO lot_walk_photos (audit_id, file_key, filename, content_type, size, caption, created_at) VALUES (?, ?, 'extra.jpg', 'image/jpeg', 4, '', '2026-12-11T00:00:00Z')`,
  );
  for (let i = 0; i < LOT_WALK_PHOTO_MAX_PER_WALK - 3; i += 1) insert.run(walkA, `extra-${i}`);
  assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_photos WHERE audit_id = ?`).get(walkA).n, LOT_WALK_PHOTO_MAX_PER_WALK);
  const full = await postPhoto(jpeg, { auditId: walkA, filename: "one-more.jpg" });
  assert.equal(full.status, 400);
  assert.match((await full.json()).error, new RegExp(String(LOT_WALK_PHOTO_MAX_PER_WALK)));
  assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_photos WHERE audit_id = ?`).get(walkA).n, LOT_WALK_PHOTO_MAX_PER_WALK);

  const huge = new Uint8Array(LOT_WALK_PHOTO_MAX_BYTES + 1);
  huge[0] = 0xff;
  huge[1] = 0xd8;
  huge[2] = 0xff;
  const tooBig = await postPhoto(huge, { auditId: walkB, filename: "huge.jpg" });
  assert.equal(tooBig.status, 413);

  const walksBefore = db.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_audits`).get().n;
  const originalPut = bucket.put.bind(bucket);
  bucket.put = async () => { throw new Error("disk full"); };
  const failedPut = await postPhoto(jpeg, { filename: "new-walk.jpg" });
  assert.equal(failedPut.status, 503);
  assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS n FROM lot_walk_audits`).get().n, walksBefore);
  bucket.put = originalPut;

  bucket.objects.delete(key);
  const missingBytes = await photoRoute.GET(new Request("https://deltaintelligence.cc/api/lot-walk/photos/1"), photoParams(firstBody.photo.id));
  assert.equal(missingBytes.status, 404);
  assert.match((await missingBytes.json()).error, /missing from storage/);

  const removed = await photoRoute.DELETE(new Request("https://deltaintelligence.cc/api/lot-walk/photos/1", { method: "DELETE" }), photoParams(thirdBody.photo.id));
  assert.equal(removed.status, 200);
  const gone = await photoRoute.GET(new Request("https://deltaintelligence.cc/api/lot-walk/photos/gone"), photoParams(thirdBody.photo.id));
  assert.equal(gone.status, 404);
  const webpKey = db.sqlite.prepare(`SELECT file_key FROM lot_walk_photos WHERE id = ?`).get(thirdBody.photo.id);
  assert.equal(webpKey, undefined);

  const originalDelete = bucket.delete.bind(bucket);
  bucket.delete = async () => { throw new Error("cannot delete"); };
  const blocked = await photoRoute.DELETE(new Request("https://deltaintelligence.cc/api/lot-walk/photos/2", { method: "DELETE" }), photoParams(secondBody.photo.id));
  assert.equal(blocked.status, 503);
  assert.equal(db.sqlite.prepare(`SELECT id FROM lot_walk_photos WHERE id = ?`).get(secondBody.photo.id).id, secondBody.photo.id);
  bucket.delete = originalDelete;

  const cleared = await photoRoute.PATCH(new Request("https://deltaintelligence.cc/api/lot-walk/photos/1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ caption: "   " }),
  }), photoParams(firstBody.photo.id));
  assert.equal((await cleared.json()).photo.caption, "");

  const absent = await photoRoute.DELETE(new Request("https://deltaintelligence.cc/api/lot-walk/photos/0", { method: "DELETE" }), photoParams("nope"));
  assert.equal(absent.status, 404);

  const savedBucket = globalThis.__payrollRuntimeEnv.BUCKET;
  globalThis.__payrollRuntimeEnv.BUCKET = undefined;
  const unconfigured = await postPhoto(jpeg, { auditId: walkB });
  assert.equal(unconfigured.status, 503);
  assert.match((await unconfigured.json()).error, /not configured/);
  globalThis.__payrollRuntimeEnv.BUCKET = savedBucket;
});
