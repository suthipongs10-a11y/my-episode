// Pure helpers behind <Art>. No React, no DOM: given an image path and the art
// registry, decide whether there is a real image or a placeholder, and what the
// placeholder looks like. Kept apart from Art.tsx so it can be tested in node.

export interface ArtEntry {
  width: number;
  height: number;
  bytes: number;
}

// Shape of src/data/art-manifest.json, written by `npm run import-art`.
export interface ArtRegistry {
  version: number;
  files: Record<string, ArtEntry>;
}

export interface RealArt {
  kind: "image";
  url: string;
  width: number;
  height: number;
}

export interface PlaceholderArt {
  kind: "placeholder";
  /** File name without folder and extension, e.g. "m01_rat_ironfang". */
  label: string;
  /** Width and height of the box, as a ratio. */
  aspect: { width: number; height: number };
  /** Ready for the CSS `aspect-ratio` property, e.g. "3 / 2". */
  aspectRatio: string;
  /** CSS background colour. Always dark enough for light text to be readable. */
  color: string;
}

export type ArtInfo = RealArt | PlaceholderArt;

const ASPECTS: Record<string, { width: number; height: number }> = {
  bg: { width: 3, height: 2 },
  cg: { width: 3, height: 2 },
  char: { width: 2, height: 3 },
  monster: { width: 1, height: 1 },
  pet: { width: 1, height: 1 },
  icon: { width: 1, height: 1 },
  ui: { width: 1, height: 1 },
};

// One base hue per folder, so a screen full of placeholders still tells scenes
// from monsters from icons at a glance.
const FOLDER_HUES: Record<string, number> = {
  char: 30,
  icon: 75,
  pet: 125,
  ui: 170,
  bg: 215,
  cg: 275,
  monster: 350,
};

const SQUARE = { width: 1, height: 1 };

function folderOf(path: string): string {
  const slash = path.indexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

/** Folder and extension stripped: "monster/m01_rat_ironfang.webp" -> "m01_rat_ironfang". */
export function artLabel(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

// FNV-1a, 32 bit. Deterministic, no randomness.
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Same path, same colour, every time. Different paths in one folder differ in
 *  hue (+-27 degrees), lightness (5 steps) and saturation (3 steps). */
export function artColor(path: string): string {
  const h = hash32(path);
  const baseHue = FOLDER_HUES[folderOf(path)];
  if (baseHue === undefined) {
    // Not one of the seven folders: neutral grey, still varied by lightness.
    return `hsl(30 6% ${20 + (h % 5) * 4}%)`;
  }
  const hue = (baseHue + ((h % 55) - 27) + 360) % 360;
  const lightness = 20 + (Math.floor(h / 55) % 5) * 4;
  const saturation = 32 + (Math.floor(h / 275) % 3) * 9;
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${base}assets/${path}`;
}

export function resolveArt(
  path: string,
  registry: ArtRegistry,
  baseUrl: string = import.meta.env.BASE_URL,
): ArtInfo {
  const clean = path.replace(/^\/+/, "");
  const entry = Object.hasOwn(registry.files, clean) ? registry.files[clean] : undefined;
  if (entry) {
    return {
      kind: "image",
      url: joinUrl(baseUrl, clean),
      width: entry.width,
      height: entry.height,
    };
  }
  const aspect = ASPECTS[folderOf(clean)] ?? SQUARE;
  return {
    kind: "placeholder",
    label: artLabel(clean),
    aspect,
    aspectRatio: `${aspect.width} / ${aspect.height}`,
    color: artColor(clean),
  };
}

/** Whether a picture can be drawn. */
export type ArtExists = (path: string) => boolean;

/** `path` if it can be drawn, else `fallback` (the home city's picture of the same thing): the game plays without art not yet drawn. */
export function pickArt(path: string, fallback: string | undefined, exists: ArtExists): string {
  return exists(path) || fallback === undefined ? path : fallback;
}
