// Shared photo attachment limits, validation, and JPEG encoding for the phone and React pages.

export const MAX_PHOTOS = 3;
export const MAX_SOURCE_BYTES = 20_000_000;
export const MAX_OUTPUT_BYTES = 2_500_000;
export const MAX_EDGE = 2048;

export const JPEG_PREFIX = "data:image/jpeg;base64,";
export const MAX_ENCODED_LEN = 3_500_000;
export const MAX_SERVER_BYTES = 2_621_440;

const IMAGE_ID = /^[a-f0-9]{32}$/;

/** True when a transcript image ID matches the 32-char lowercase hex contract. */
export function isImageId(value) {
  return typeof value === "string" && IMAGE_ID.test(value);
}

/** Validates a picked or pasted file against the shared attachment limits. */
export function validatePhotoFile(file, currentCount) {
  if (file.type && !file.type.startsWith("image/")) return "Only images can be attached.";
  if (file.size > MAX_SOURCE_BYTES) return "Each photo must be 20 MB or smaller.";
  if (currentCount >= MAX_PHOTOS) return "You can attach up to 3 photos.";
  return "";
}

/** Computes decoded byte length for a base64 data URL. */
export function base64ByteLength(dataUrl) {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const padding = base64.match(/=*$/)?.[0].length ?? 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** Reads a File or Blob as a data URL without creating a `blob:` URL. */
export function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Unreadable file")));
    reader.onerror = () => reject(reader.error ?? new Error("Unreadable file"));
    reader.readAsDataURL(file);
  });
}

/**
 * Decodes an image file and encodes a bounded JPEG data URL accepted by validImages().
 * The React page may only draw `data:` pictures. The phone page may use `blob:`, which needs far less memory.
 */
export async function encodePhoto(file, address = readAsDataUrl) {
  const url = await address(file);
  try {
    return await encoded(url);
  } finally {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }
}

async function encoded(url) {
  const source = new Image();
  source.src = url;
  await source.decode();
  const { naturalWidth: width, naturalHeight: height } = source;
  if (!width || !height) throw new Error("Empty image");

  const canvas = document.createElement("canvas");
  for (let edge = Math.min(MAX_EDGE, Math.max(width, height)); edge > 0; edge = Math.floor(edge * 0.8)) {
    const scale = Math.min(1, edge / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas context");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL("image/jpeg", 0.9);
    if (!result.startsWith(JPEG_PREFIX)) break;
    if (base64ByteLength(result) <= MAX_OUTPUT_BYTES) return result;
    if (edge <= 256) break;
  }
  throw new Error("Could not encode image");
}

/** Client-side check mirroring scripts/phone-images.js validImages() for JPEG data URLs. */
export function isValidJpegDataUrl(value) {
  if (typeof value !== "string" || value.length > MAX_ENCODED_LEN || !value.startsWith(JPEG_PREFIX)) return false;
  const data = value.slice(JPEG_PREFIX.length);
  if (!data.startsWith("/9j/") || /[^a-zA-Z0-9+/=]/.test(data)) return false;
  try {
    const bytes = base64ByteLength(value);
    if (bytes <= 4 || bytes > MAX_SERVER_BYTES) return false;
    const binary = atob(data);
    return btoa(binary) === data && binary.charCodeAt(binary.length - 2) === 0xff && binary.charCodeAt(binary.length - 1) === 0xd9;
  } catch {
    return false;
  }
}

export function sameImages(a = [], b = []) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
