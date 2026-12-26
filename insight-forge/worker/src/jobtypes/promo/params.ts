import type { FieldError } from "../../core/registry";

/**
 * promo.kit: parameters and their validation. Defaults are filled in here, so
 * every builder downstream sees one complete, normalised shape.
 */

export const PLATFORMS = ["mobile", "pc", "console", "web"] as const;
export const LANGUAGES = ["th", "en", "zh-Hans", "zh-Hant", "ja", "ko", "vi", "id", "ms", "es", "pt-BR"] as const;
/** Canonical order: writing items follow it whatever order the order lists them in. */
export const DELIVERABLES = ["store_listing", "press_kit", "social_calendar", "video_scripts", "ad_copy", "trailer_script", "community", "creator_outreach"] as const;
export const STORES = ["google_play", "app_store", "steam", "itch", "web"] as const;
export const CHANNELS = ["facebook", "tiktok", "instagram", "youtube", "x", "discord", "line"] as const;
export const REGIONS = ["TH", "SEA", "global", "JP", "KR", "CN", "US", "EU"] as const;
export const CALENDAR_DAYS = [7, 14, 30] as const;
export const DEPTHS = ["standard", "deep"] as const;

export type Platform = (typeof PLATFORMS)[number];
export type Language = (typeof LANGUAGES)[number];
export type Deliverable = (typeof DELIVERABLES)[number];
export type Store = (typeof STORES)[number];
export type Channel = (typeof CHANNELS)[number];
export type Region = (typeof REGIONS)[number];
export type Depth = (typeof DEPTHS)[number];

export const LIMITS = {
  name: 100,
  pitch: 3000,
  genre: 200,
  features: 12,
  feature: 200,
  audience: 1000,
  business_model: 200,
  release: 100,
  links: 5,
  link: 500,
  tone: 500,
  context_paths: 3,
  context_path: 200,
  languages: 4,
  regions: 3,
  video_min: 3,
  video_max: 10,
} as const;

export const DEFAULT_LANGUAGES: Language[] = ["th", "en"];
export const DEFAULT_DELIVERABLES: Deliverable[] = ["store_listing", "press_kit", "social_calendar", "video_scripts"];
export const DEFAULT_CHANNELS: Channel[] = ["facebook", "tiktok", "youtube"];
export const DEFAULT_REGIONS: Region[] = ["TH", "global"];
export const DEFAULT_PLATFORMS: Platform[] = ["mobile"];
export const DEFAULT_CALENDAR_DAYS = 30;
export const DEFAULT_VIDEO_COUNT = 5;

export interface Game {
  name: string;
  pitch: string;
  genre?: string;
  features: string[];
  audience?: string;
  platforms: Platform[];
  business_model?: string;
  release?: string;
  links: string[];
  tone?: string;
}

export interface PromoParams {
  game: Game;
  context_paths: string[];
  /** In the order's own order: the first is the primary language. */
  languages: Language[];
  /** The rest are sets, kept in canonical order. */
  deliverables: Deliverable[];
  stores: Store[];
  channels: Channel[];
  calendar_days: 7 | 14 | 30;
  video_count: number;
  regions: Region[];
  research: boolean;
  depth: Depth;
  save_to_repo: boolean;
}

const KNOWN = new Set(["game", "context_paths", "languages", "deliverables", "stores", "channels", "calendar_days", "video_count", "regions", "research", "depth", "save_to_repo"]);
const GAME_KNOWN = new Set(["name", "pitch", "genre", "features", "audience", "platforms", "business_model", "release", "links", "tone"]);
const MAX_ERRORS = 30;

/** Stores a platform implies when the order names none. Console adds nothing. */
export function defaultStores(platforms: readonly Platform[]): Store[] {
  const s = new Set<Store>();
  if (platforms.includes("mobile")) { s.add("google_play"); s.add("app_store"); }
  if (platforms.includes("pc")) s.add("steam");
  if (platforms.includes("web")) s.add("web");
  return STORES.filter((x) => s.has(x));
}

/** Plain relative repo path: no leading slash, no "..", no backslash, no control characters. */
export function isRepoPath(p: string): boolean {
  if (p.length === 0 || p.length > LIMITS.context_path || p.startsWith("/") || p.includes("\\")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
  } catch {
    return false;
  }
}

/** Validates an order's params and, when they are fine, returns them with defaults filled in. */
export function checkParams(raw: unknown): { params: PromoParams | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const add = (field: string, message: string) => void errors.push({ field: `params.${field}`, message });
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { params: null, errors: [{ field: "params", message: "must be an object" }] };
  const p = raw as Record<string, unknown>;
  for (const k of Object.keys(p)) if (!KNOWN.has(k)) add(k, "unknown field");

  const str = (obj: Record<string, unknown>, prefix: string, field: string, max: number, required: boolean): string | undefined => {
    const v = obj[field];
    if (v === undefined) {
      if (required) add(`${prefix}${field}`, `required: a string of 1 to ${max} characters`);
      return undefined;
    }
    if (typeof v !== "string" || v.length > max || (required && v.trim() === "")) {
      add(`${prefix}${field}`, required ? `must be a string of 1 to ${max} characters` : `must be a string of at most ${max} characters`);
      return undefined;
    }
    return v.trim() === "" ? undefined : v.trim();
  };

  function pickSet<T extends string | number>(obj: Record<string, unknown>, prefix: string, name: string, allowed: readonly T[], min: number, max: number): T[] | undefined | null {
    const v = obj[name];
    const field = `${prefix}${name}`;
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length < min || v.length > max) {
      add(field, `must be a list of ${min} to ${max} values from: ${allowed.join(", ")}`);
      return null;
    }
    const seen = new Set<unknown>();
    let ok = true;
    v.forEach((x, i) => {
      if (!(allowed as readonly unknown[]).includes(x)) {
        add(`${field}[${i}]`, `must be one of: ${allowed.join(", ")}`);
        ok = false;
      } else if (seen.has(x)) {
        add(`${field}[${i}]`, "repeated value");
        ok = false;
      } else seen.add(x);
    });
    return ok ? (v as T[]) : null;
  }
  const canonical = <T>(all: readonly T[], chosen: readonly T[]): T[] => all.filter((x) => chosen.includes(x));

  // ---- game
  let game: Game | null = null;
  const g = p.game;
  if (g === undefined) add("game", "required: an object with at least name and pitch");
  else if (typeof g !== "object" || g === null || Array.isArray(g)) add("game", "must be an object with at least name and pitch");
  else {
    const o = g as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!GAME_KNOWN.has(k)) add(`game.${k}`, "unknown field");
    const name = str(o, "game.", "name", LIMITS.name, true);
    const pitch = str(o, "game.", "pitch", LIMITS.pitch, true);
    const genre = str(o, "game.", "genre", LIMITS.genre, false);
    const audience = str(o, "game.", "audience", LIMITS.audience, false);
    const business = str(o, "game.", "business_model", LIMITS.business_model, false);
    const release = str(o, "game.", "release", LIMITS.release, false);
    const tone = str(o, "game.", "tone", LIMITS.tone, false);
    let features: string[] = [];
    if (o.features !== undefined) {
      if (!Array.isArray(o.features) || o.features.length > LIMITS.features) add("game.features", `must be a list of at most ${LIMITS.features} strings`);
      else {
        o.features.forEach((f, i) => {
          if (typeof f !== "string" || f.trim() === "" || f.length > LIMITS.feature) add(`game.features[${i}]`, `must be a string of 1 to ${LIMITS.feature} characters`);
        });
        features = (o.features as unknown[]).filter((f): f is string => typeof f === "string").map((f) => f.trim()).filter(Boolean);
      }
    }
    let links: string[] = [];
    if (o.links !== undefined) {
      if (!Array.isArray(o.links) || o.links.length > LIMITS.links) add("game.links", `must be a list of at most ${LIMITS.links} URLs`);
      else {
        o.links.forEach((l, i) => {
          if (typeof l !== "string" || l.length > LIMITS.link || !isHttpUrl(l.trim())) add(`game.links[${i}]`, `must be an http or https URL of at most ${LIMITS.link} characters`);
        });
        links = (o.links as unknown[]).filter((l): l is string => typeof l === "string").map((l) => l.trim());
      }
    }
    const platforms = pickSet(o, "game.", "platforms", PLATFORMS, 1, PLATFORMS.length);
    if (name && pitch && platforms !== null) {
      game = {
        name, pitch, features, links,
        platforms: canonical(PLATFORMS, platforms ?? DEFAULT_PLATFORMS),
        ...(genre ? { genre } : {}),
        ...(audience ? { audience } : {}),
        ...(business ? { business_model: business } : {}),
        ...(release ? { release } : {}),
        ...(tone ? { tone } : {}),
      };
    }
  }

  // ---- context paths
  let contextPaths: string[] = [];
  if (p.context_paths !== undefined) {
    if (!Array.isArray(p.context_paths) || p.context_paths.length > LIMITS.context_paths) add("context_paths", `must be a list of at most ${LIMITS.context_paths} repo paths`);
    else {
      const seen = new Set<string>();
      p.context_paths.forEach((c, i) => {
        if (typeof c !== "string" || !isRepoPath(c)) add(`context_paths[${i}]`, `must be a relative repo path of 1 to ${LIMITS.context_path} characters, without a leading "/", ".." or "\\"`);
        else if (seen.has(c)) add(`context_paths[${i}]`, "repeated path");
        else seen.add(c);
      });
      contextPaths = [...seen];
    }
  }

  // ---- sets
  const languages = pickSet(p, "", "languages", LANGUAGES, 1, LIMITS.languages);
  const deliverables = pickSet(p, "", "deliverables", DELIVERABLES, 1, DELIVERABLES.length);
  const stores = pickSet(p, "", "stores", STORES, 1, STORES.length);
  const channels = pickSet(p, "", "channels", CHANNELS, 1, CHANNELS.length);
  const regions = pickSet(p, "", "regions", REGIONS, 1, LIMITS.regions);

  let calendarDays: 7 | 14 | 30 = DEFAULT_CALENDAR_DAYS;
  if (p.calendar_days !== undefined) {
    if (!(CALENDAR_DAYS as readonly unknown[]).includes(p.calendar_days)) add("calendar_days", "must be 7, 14 or 30");
    else calendarDays = p.calendar_days as 7 | 14 | 30;
  }
  let videoCount = DEFAULT_VIDEO_COUNT;
  if (p.video_count !== undefined) {
    const v = p.video_count;
    if (typeof v !== "number" || !Number.isInteger(v) || v < LIMITS.video_min || v > LIMITS.video_max) add("video_count", `must be an integer from ${LIMITS.video_min} to ${LIMITS.video_max}`);
    else videoCount = v;
  }
  let depth: Depth = "standard";
  if (p.depth !== undefined) {
    if (typeof p.depth !== "string" || !(DEPTHS as readonly string[]).includes(p.depth)) add("depth", `must be one of: ${DEPTHS.join(", ")}`);
    else depth = p.depth as Depth;
  }
  for (const k of ["research", "save_to_repo"]) if (p[k] !== undefined && typeof p[k] !== "boolean") add(k, "must be true or false");

  const chosen = canonical(DELIVERABLES, deliverables ?? DEFAULT_DELIVERABLES);
  const resolvedStores = stores ? canonical(STORES, stores) : game ? defaultStores(game.platforms) : [];
  if (game && stores === undefined && resolvedStores.length === 0 && chosen.includes("store_listing")) {
    add("stores", "required when store_listing is chosen and the platforms imply no store (console only): name the stores");
  }

  if (errors.length > 0 || !game || languages === null || deliverables === null || stores === null || channels === null || regions === null) {
    return { params: null, errors: errors.slice(0, MAX_ERRORS) };
  }
  return {
    params: {
      game,
      context_paths: contextPaths,
      languages: languages ?? [...DEFAULT_LANGUAGES],
      deliverables: chosen,
      stores: resolvedStores,
      channels: canonical(CHANNELS, channels ?? DEFAULT_CHANNELS),
      calendar_days: calendarDays,
      video_count: videoCount,
      regions: canonical(REGIONS, regions ?? DEFAULT_REGIONS),
      research: p.research !== false,
      depth,
      save_to_repo: p.save_to_repo === true,
    },
    errors: [],
  };
}
