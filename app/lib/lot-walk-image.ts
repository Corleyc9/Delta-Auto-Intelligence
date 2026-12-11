// v1.6.53: shrink a phone photo in the browser before it hits the Worker.
import { LOT_WALK_PHOTO_MAX_BYTES, LOT_WALK_PHOTO_MAX_EDGE } from "./lot-walk-photo-limits.ts";

const QUALITY = 0.82;

export function fitPhotoSize(width: number, height: number, maxEdge = LOT_WALK_PHOTO_MAX_EDGE) {
  const safeWidth = Number.isFinite(width) ? Math.max(1, Math.round(width)) : 1;
  const safeHeight = Number.isFinite(height) ? Math.max(1, Math.round(height)) : 1;
  const edge = Math.max(safeWidth, safeHeight);
  if (edge <= maxEdge) return { width: safeWidth, height: safeHeight };
  const scale = maxEdge / edge;
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  };
}

function looksLikePhoto(file: File) {
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name);
}

async function bitmapFrom(file: File) {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return createImageBitmap(file);
  }
}

async function decodePhoto(file: File) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await bitmapFrom(file);
      return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    } catch { /* HTMLImageElement below */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("This picture couldn't be read. Try a JPEG or take it again."));
      element.src = url;
    });
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      source: image,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Long edge at most 2048px, JPEG, so a camera roll photo stays well under the 8 MB limit. */
export async function compressLotWalkPhoto(file: File): Promise<Blob> {
  if (!file.size) throw new Error("That picture is empty.");
  if (!looksLikePhoto(file)) throw new Error("Choose a picture from your camera or photo library.");
  if (typeof document === "undefined") throw new Error("Pictures can only be prepared in the browser.");
  const image = await decodePhoto(file);
  try {
    const { width, height } = fitPhotoSize(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser couldn't prepare the picture.");
    context.drawImage(image.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    if (!blob || blob.size < 1) throw new Error("This picture couldn't be prepared. Try a JPEG or take it again.");
    if (blob.size > LOT_WALK_PHOTO_MAX_BYTES) throw new Error("This picture is still too large after resizing. Try a closer crop.");
    return blob;
  } finally {
    image.close();
  }
}

export function uploadLotWalkPhotoFile(
  blob: Blob,
  filename: string,
  auditId: number | null,
  onProgress: (fraction: number) => void,
): Promise<{ auditId: number; createdWalk: boolean; photo: { id: number; auditId: number; filename: string; caption: string } }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const query = new URLSearchParams();
    if (auditId) query.set("auditId", String(auditId));
    const suffix = query.toString();
    request.open("POST", `/api/lot-walk/photos${suffix ? `?${suffix}` : ""}`);
    request.setRequestHeader("Content-Type", blob.type || "image/jpeg");
    request.setRequestHeader("x-lot-walk-filename", encodeURIComponent(filename.slice(0, 180)));
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
    };
    request.onload = () => {
      let payload: { error?: string; auditId?: number; createdWalk?: boolean; photo?: { id: number; auditId: number; filename: string; caption: string } } = {};
      try { payload = JSON.parse(request.responseText); } catch { /* handled below */ }
      if (request.status >= 200 && request.status < 300 && payload.photo && payload.auditId) {
        resolve({ auditId: payload.auditId, createdWalk: Boolean(payload.createdWalk), photo: payload.photo });
        return;
      }
      reject(new Error(payload.error || "The picture could not be uploaded. Try again."));
    };
    request.onerror = () => reject(new Error("Upload lost connection. Check the signal and try again."));
    request.onabort = () => reject(new Error("The picture upload was cancelled."));
    request.send(blob);
  });
}
