import type { FieldError } from "../../core/registry";

/** prop.model params: shape, validation, Meshy prices and the schema Claude reads. */

export const MAX_ITEMS = 30;
export const PROMPT_MAX = 800;
export const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const UPLOAD_RE = /^uploads\/[0-9a-f-]{36}\.(png|jpg|webp)$/;
const REPO_PATH_RE = /^[A-Za-z0-9._ -]+(\/[A-Za-z0-9._ -]+)*\.(png|jpe?g|webp)$/i;
const REPO_PATH_MAX = 300;

export type Quality = "game" | "hero";
export type TextureResolution = "2k" | "4k" | "8k";
export type ImageRef = { upload: string } | { repo_path: string };

export interface PropItem {
  id: string;
  prompt?: string;
  image?: ImageRef;
  texture_prompt?: string;
  texture_image?: ImageRef;
  polycount?: number;
  retexture?: { prompt?: string; image?: ImageRef };
}

export interface PropParams {
  quality?: Quality;
  style?: string;
  texture_resolution?: TextureResolution;
  enable_pbr?: boolean;
  items: PropItem[];
  save_to_repo?: boolean;
}

export const POLYCOUNT: Record<Quality, { min: number; max: number; default: number }> = {
  game: { min: 500, max: 30_000, default: 8_000 },
  hero: { min: 1_000, max: 300_000, default: 30_000 },
};

/**
 * Meshy credits per call, from https://docs.meshy.ai/api/pricing (checked
 * 25 Dec 2026). Text to 3D and Image to 3D cost the same.
 * - meshy-t3-preview, textured 2K (texture meshy-n1 or meshy-7): 20
 * - meshy-7.5, textured 2K or 4K: 30; 8K: 35
 * - Retexture 2K or 4K: 10; 8K: 15
 */
export function generateCredits(quality: Quality, res: TextureResolution): number {
  if (quality === "game") return 20;
  return res === "8k" ? 35 : 30;
}

export function retextureCredits(res: TextureResolution): number {
  return res === "8k" ? 15 : 10;
}

/** The texture resolution every texturing call of this job uses. Game quality is always 2K. */
export const resolutionOf = (p: PropParams): TextureResolution => (p.quality === "hero" ? (p.texture_resolution ?? "2k") : "2k");
export const qualityOf = (p: PropParams): Quality => p.quality ?? "game";

/** The most one item can cost: its generate step plus its retexture step if asked for. */
export function itemCredits(p: PropParams, item: PropItem): number {
  const res = resolutionOf(p);
  return generateCredits(qualityOf(p), res) + (item.retexture ? retextureCredits(res) : 0);
}

/** The exact worst case of an order, which is also the job's Meshy ceiling. */
export function maxCredits(p: PropParams): number {
  return p.items.reduce((sum, item) => sum + itemCredits(p, item), 0);
}

/** A prompt with the shared style appended. */
export function withStyle(text: string, style: string | undefined): string {
  const s = style?.trim();
  return s ? `${text.trim()}, ${s}` : text.trim();
}

function checkImageRef(v: unknown, field: string, errors: FieldError[]): void {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    return void errors.push({ field, message: 'an object: { "upload": "uploads/<uuid>.png" } or { "repo_path": "art/ref.png" }' });
  }
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== 1 || !["upload", "repo_path"].includes(keys[0]!)) {
    return void errors.push({ field, message: 'exactly one of "upload" or "repo_path"' });
  }
  if ("upload" in o) {
    if (typeof o.upload !== "string" || !UPLOAD_RE.test(o.upload)) errors.push({ field: `${field}.upload`, message: "an uploads/<uuid>.png|jpg|webp key from the Forge app's upload" });
    return;
  }
  const path = o.repo_path;
  if (
    typeof path !== "string" || path.length > REPO_PATH_MAX || !REPO_PATH_RE.test(path) ||
    path.split("/").some((seg) => seg === "." || seg === ".." || seg.trim() !== seg)
  ) {
    errors.push({ field: `${field}.repo_path`, message: `a relative path in the game repo to a .png, .jpg or .webp file, at most ${REPO_PATH_MAX} characters, no ".." or leading "/"` });
  }
}

function checkPrompt(v: unknown, field: string, style: string | undefined, errors: FieldError[]): void {
  if (typeof v !== "string" || v.trim() === "") return void errors.push({ field, message: "a non-empty string" });
  const full = withStyle(v, style);
  if (full.length > PROMPT_MAX) {
    errors.push({ field, message: `at most ${PROMPT_MAX} characters including the shared style (now ${full.length})` });
  }
}

export function validateParams(raw: Record<string, unknown>): FieldError[] {
  const errors: FieldError[] = [];
  const known = ["quality", "style", "texture_resolution", "enable_pbr", "items", "save_to_repo"];
  for (const k of Object.keys(raw)) if (!known.includes(k)) errors.push({ field: `params.${k}`, message: "unknown field" });

  const quality = raw.quality;
  if (quality !== undefined && quality !== "game" && quality !== "hero") errors.push({ field: "params.quality", message: 'must be "game" or "hero"' });
  const q: Quality = quality === "hero" ? "hero" : "game";

  let style: string | undefined;
  if (raw.style !== undefined) {
    if (typeof raw.style !== "string" || raw.style.length > PROMPT_MAX) errors.push({ field: "params.style", message: `a string of at most ${PROMPT_MAX} characters` });
    else style = raw.style;
  }
  if (raw.texture_resolution !== undefined) {
    if (!["2k", "4k", "8k"].includes(raw.texture_resolution as string)) errors.push({ field: "params.texture_resolution", message: 'must be "2k", "4k" or "8k"' });
    else if (q !== "hero") errors.push({ field: "params.texture_resolution", message: 'only with quality "hero" (game quality is always 2K)' });
  }
  if (raw.enable_pbr !== undefined) {
    if (typeof raw.enable_pbr !== "boolean") errors.push({ field: "params.enable_pbr", message: "must be true or false" });
    else if (q !== "hero") errors.push({ field: "params.enable_pbr", message: 'only with quality "hero"' });
  }
  if (raw.save_to_repo !== undefined && typeof raw.save_to_repo !== "boolean") errors.push({ field: "params.save_to_repo", message: "must be true or false" });

  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > MAX_ITEMS) {
    errors.push({ field: "params.items", message: `a list of 1 to ${MAX_ITEMS} props` });
    return errors.slice(0, 30);
  }
  const range = POLYCOUNT[q];
  const seen = new Set<string>();
  raw.items.forEach((it: unknown, i) => {
    const f = `params.items[${i}]`;
    if (typeof it !== "object" || it === null || Array.isArray(it)) return void errors.push({ field: f, message: "an object" });
    const o = it as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (!["id", "prompt", "image", "texture_prompt", "texture_image", "polycount", "retexture"].includes(k)) errors.push({ field: `${f}.${k}`, message: "unknown field" });
    }
    if (typeof o.id !== "string" || !ID_RE.test(o.id)) errors.push({ field: `${f}.id`, message: "lowercase letters, digits, - and _, starting with a letter or digit, at most 40 characters" });
    else if (seen.has(o.id)) errors.push({ field: `${f}.id`, message: "repeated id" });
    else seen.add(o.id);

    if ((o.prompt === undefined) === (o.image === undefined)) errors.push({ field: f, message: 'give exactly one of "prompt" (text to 3D) or "image" (image to 3D)' });
    if (o.prompt !== undefined) checkPrompt(o.prompt, `${f}.prompt`, style, errors);
    if (o.image !== undefined) checkImageRef(o.image, `${f}.image`, errors);

    if (o.texture_prompt !== undefined && o.texture_image !== undefined) errors.push({ field: f, message: 'give at most one of "texture_prompt" or "texture_image"' });
    if (o.texture_prompt !== undefined) checkPrompt(o.texture_prompt, `${f}.texture_prompt`, style, errors);
    if (o.texture_image !== undefined) checkImageRef(o.texture_image, `${f}.texture_image`, errors);

    if (o.polycount !== undefined && (typeof o.polycount !== "number" || !Number.isInteger(o.polycount) || o.polycount < range.min || o.polycount > range.max)) {
      errors.push({ field: `${f}.polycount`, message: `an integer from ${range.min} to ${range.max} for quality "${q}"` });
    }
    if (o.retexture !== undefined) {
      const r = o.retexture;
      if (typeof r !== "object" || r === null || Array.isArray(r)) return void errors.push({ field: `${f}.retexture`, message: 'an object with "prompt" or "image"' });
      const ro = r as Record<string, unknown>;
      for (const k of Object.keys(ro)) if (!["prompt", "image"].includes(k)) errors.push({ field: `${f}.retexture.${k}`, message: "unknown field" });
      if ((ro.prompt === undefined) === (ro.image === undefined)) errors.push({ field: `${f}.retexture`, message: 'give exactly one of "prompt" or "image"' });
      if (ro.prompt !== undefined) checkPrompt(ro.prompt, `${f}.retexture.prompt`, style, errors);
      if (ro.image !== undefined) checkImageRef(ro.image, `${f}.retexture.image`, errors);
    }
  });
  return errors.slice(0, 30);
}

const IMAGE_REF_SCHEMA = {
  description:
    "A reference picture (PNG, JPG or WebP, at most 10 MB, at least 32 px): either a picture the owner uploaded in the Forge app, or a file in the game repo at the order's ref.",
  oneOf: [
    { type: "object", additionalProperties: false, required: ["upload"], properties: { upload: { type: "string", pattern: UPLOAD_RE.source, description: "Upload key returned by the Forge app." } } },
    { type: "object", additionalProperties: false, required: ["repo_path"], properties: { repo_path: { type: "string", maxLength: REPO_PATH_MAX, description: 'Relative path in the game repo, e.g. "art/props/sword_ref.png". No ".." and no leading "/".' } } },
  ],
};

export const PARAMS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    quality: {
      type: "string",
      enum: ["game", "hero"],
      default: "game",
      description:
        '"game" (default): low-poly game-ready triangle mesh, 2K base-colour texture, 20 Meshy credits per prop, polycount 500-30000 (default 8000). ' +
        '"hero": detailed remeshed triangle mesh with a PBR-capable texture, 30 credits per prop (35 at 8K), polycount 1000-300000 (default 30000). Use hero only for a few showcase props.',
    },
    style: {
      type: "string",
      maxLength: PROMPT_MAX,
      description:
        'Shared art direction appended (after ", ") to every text prompt, texture_prompt and retexture prompt, e.g. "wuxia game prop, stylized hand-painted, warm lacquer and bronze". Each prompt plus style must stay within 800 characters. Not applied to picture inputs.',
    },
    texture_resolution: { type: "string", enum: ["2k", "4k", "8k"], default: "2k", description: 'Only with quality "hero". 8k raises the generate step to 35 credits and a retexture to 15.' },
    enable_pbr: { type: "boolean", description: 'Only with quality "hero": also produce metallic, roughness and normal maps. No extra credits.' },
    items: {
      type: "array",
      minItems: 1,
      maxItems: MAX_ITEMS,
      description: "The props to make, one GLB each. Each item is either a text prompt (text to 3D) or a reference picture (image to 3D).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string", pattern: ID_RE.source, description: 'Unique file name for this prop, e.g. "jade-sword". Used for <id>.glb and <id>.png.' },
          prompt: { type: "string", maxLength: PROMPT_MAX, description: 'What the prop is, in English, as one object: e.g. "a straight double-edged jian sword with a jade pommel and red tassel". Give prompt or image, not both.' },
          image: IMAGE_REF_SCHEMA,
          texture_prompt: {
            type: "string",
            maxLength: PROMPT_MAX,
            description: "Optional texture description for the first model. With game quality it switches the texture model from the base-colour one to the prompt-driven one, same price.",
          },
          texture_image: { ...IMAGE_REF_SCHEMA, description: "Optional picture to take the texture from. At most one of texture_prompt or texture_image." },
          polycount: { type: "integer", description: "Target triangle count; range and default depend on quality." },
          retexture: {
            type: "object",
            additionalProperties: false,
            description:
              "Optional second step: paint the finished model again from a prompt or a picture (10 credits, 15 at 8K). If it fails, the model from the first step is kept.",
            properties: {
              prompt: { type: "string", maxLength: PROMPT_MAX, description: "New texture description." },
              image: { ...IMAGE_REF_SCHEMA, description: "Picture to take the new texture from. Give prompt or image, not both." },
            },
          },
        },
      },
    },
    save_to_repo: {
      type: "boolean",
      description: "Also commit every GLB and thumbnail to the game repo under forge/props/<job_id>/ on branch forge/<job_id> (no PR). A failed commit does not fail the job.",
    },
  },
};
