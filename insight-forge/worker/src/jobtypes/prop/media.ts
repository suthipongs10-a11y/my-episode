/** Small byte helpers for prop.model: picture type and size from file headers, base64. */

export type PictureType = "png" | "jpg" | "webp";

export const MIME: Record<PictureType, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** The picture type the bytes really are, whatever the file name says. */
export function sniffPicture(b: Uint8Array): PictureType | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "webp";
  return null;
}

/** Pixel size from a PNG, JPEG or WebP header, or null when it cannot be read. */
export function pictureSize(b: Uint8Array): { width: number; height: number } | null {
  const type = sniffPicture(b);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (type === "png") {
    if (b.length < 24 || ascii(b, 12, 16) !== "IHDR") return null;
    return positive(v.getUint32(16), v.getUint32(20));
  }
  if (type === "jpg") {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = v.getUint16(i + 2);
      // Start-of-frame markers carry the size; C4, C8 and CC are other tables.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return positive(v.getUint16(i + 7), v.getUint16(i + 5));
      }
      i += 2 + len;
    }
    return null;
  }
  if (type === "webp") {
    if (b.length < 30) return null;
    const chunk = ascii(b, 12, 16);
    if (chunk === "VP8X") return positive(1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)));
    if (chunk === "VP8 ") return positive(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    if (chunk === "VP8L") {
      const bits = v.getUint32(21, true);
      return positive((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
  }
  return null;
}

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

function ascii(b: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...b.subarray(from, to));
}

function positive(width: number, height: number): { width: number; height: number } | null {
  return width > 0 && height > 0 ? { width, height } : null;
}
