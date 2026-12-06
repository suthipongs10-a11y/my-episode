// ON-04 part 1 on the server: the feed, the realm's announcements.
//
//   GET /api/feed?after=&before=&scope=   one page of announcements, newest first;
//                                         scope: all (default) | empire | city
//
// Only the server writes the feed. A step's results (src/engine StepEvent) and
// a won duel are read against the rules of world/empire.json `feed.rules`, and
// the announcement is written in the same transaction as the step (store.saveStep
// `feed`), so a step that is not saved announces nothing. A client has no route
// that writes one, and no action that asks for one.
//
// Other server code publishes through announce() below (the market, the
// tournaments ...): a kind of pools/announce.json, the words that fill it, and
// where it is told. A disciple of a sect with sealed lips is told by alias, in
// the empire, and the sect is not named.
import { aliasFor, fillLine, sealedLips, type GameState, type StepEvent, tierOf } from "../src/engine";
import type { AnnounceLine, FeedRule, FeedScope } from "../src/schema";
import { type Deps, json, optionalAuth } from "./api";
import { serverAnnounce, serverPools } from "./data";
import type { FeedBatch, FeedWrite } from "./feedStore";

/** The kind of an announcement: a `kind` of pools/announce.json. */
export type AnnounceKind = AnnounceLine["kind"];

const feedOf = (deps: Deps) => deps.data.world.empire.feed;
const linesOf = (deps: Deps): readonly AnnounceLine[] => deps.announce ?? serverAnnounce;

// ---------------------------------------------------------------------------
// Who is told of

/** A player as an announcement names them. */
export interface Who {
  /** The name told: the character's, or an alias for a sealed disciple. */
  name: string;
  /** The id a card is opened with; null before the player's first night. */
  publicId: string | null;
  /** The sect has sealed lips: no sect name, no city, the empire hears it. */
  sealed: boolean;
}

/** `name` of an account as the world is told of them, `sect` being the sect the announcement is about. */
export async function whoIs(deps: Deps, accountId: string, name: string, sect: string | null): Promise<Who> {
  const sealed = sealedLips(deps.data, sect);
  const publicId = (await deps.store.loadShadow(accountId))?.publicId ?? null;
  if (!sealed) return { name, publicId, sealed };
  const alias = publicId === null ? feedOf(deps).words.anon : aliasFor(publicId, (deps.pools ?? serverPools).alias);
  return { name: alias, publicId, sealed };
}

// ---------------------------------------------------------------------------
// Writing

export interface Announcement {
  kind: AnnounceKind;
  /** "empire", or the city it is told in. A sealed player's is always the empire's. */
  scope: "empire" | { city: string };
  /** What fills the line's placeholders ({sect} {city} {realm} {rank} {boss} {pet}); {name} is `who`'s. */
  words?: Readonly<Record<string, string | number>>;
  /** Who it is about; a sealed disciple's alias goes in {name}, and {sect} is not told. */
  who?: Who;
  /** Told as it is, instead of a line of the pool. */
  text?: string;
  /** Written only if nothing was ever written under this key. */
  once?: string;
}

function pick<T>(deps: Deps, list: readonly T[]): T | undefined {
  const b = deps.randomBytes(2);
  return list.length === 0 ? undefined : list[((b[0] ?? 0) | ((b[1] ?? 0) << 8)) % list.length];
}

/** The row for one announcement; null when its kind has no line. */
export function feedRow(deps: Deps, a: Announcement): FeedWrite | null {
  const words = feedOf(deps).words;
  const sealed = a.who?.sealed === true;
  let text = a.text;
  if (text === undefined) {
    const all = linesOf(deps).filter((l) => l.kind === a.kind);
    // A sealed disciple's line never names a city: the empire is told, not their home.
    const safe = sealed ? all.filter((l) => !l.text.includes("{city}")) : all;
    const line = pick(deps, safe.length > 0 ? safe : all);
    if (!line) return null;
    const filled: Record<string, string | number> = { ...a.words, name: a.who?.name ?? "" };
    if (sealed) {
      filled.sect = words.sealedSect;
      filled.city = deps.data.world.empire.name;
    }
    text = fillLine(line.text, filled);
  }
  const scope = a.scope === "empire" || sealed ? "empire" : a.scope.city;
  const by = a.who ? { name: a.who.name, publicId: a.who.publicId } : null;
  return { at: deps.now(), kind: a.kind, scope, payloadJson: JSON.stringify({ text, by }), ...(a.once !== undefined ? { once: a.once } : {}) };
}

/** The batch of these announcements, for a step or a duel's end to carry; undefined when there is none. */
export function feedBatch(deps: Deps, list: readonly Announcement[]): FeedBatch | undefined {
  const rows = list.flatMap((a) => {
    const r = feedRow(deps, a);
    return r ? [r] : [];
  });
  return rows.length === 0 ? undefined : { rows, keep: feedOf(deps).keep };
}

/**
 * Announces on its own, for server code that is not a step (the market, the
 * tournaments): `announce(deps, { kind: "rare_pill", scope: { city }, who, words: { city: "..." } })`.
 * Resolve `who` with whoIs() so a sealed disciple stays sealed.
 */
export async function announce(deps: Deps, ...list: Announcement[]): Promise<void> {
  const batch = feedBatch(deps, list);
  if (batch) await deps.store.feed.add(batch);
}

// ---------------------------------------------------------------------------
// What a step announces

/** One rule that a step's results met, with the words it fills in. */
export interface Hit {
  rule: FeedRule;
  words: Record<string, string | number>;
  /** The sect the announcement is about (sealed lips are judged by it), when it has one. */
  sect: string | null;
  once?: string;
}

/**
 * The rules a step met, from its results only. `beforeSect` and `afterSect` are
 * the player's sect (world_members) before and after the step.
 */
export function feedHits(deps: Deps, before: GameState, after: GameState, events: readonly StepEvent[], beforeSect: string | null, afterSect: string | null): Hit[] {
  const data = deps.data;
  const sectName = (id: string | null) => data.world.sects.find((s) => s.id === id)?.name ?? "";
  const out: Hit[] = [];
  for (const rule of feedOf(deps).rules) {
    const t = rule.trigger;
    switch (t.type) {
      case "tier_break":
        for (const e of events) {
          if (e.type !== "realm_reached" || tierOf(data, e.from) === tierOf(data, e.realm)) continue;
          out.push({ rule, sect: afterSect, words: { realm: data.realms.find((r) => r.order === e.realm)?.name ?? "", sect: sectName(afterSect), city: cityName(deps, after.city) } });
        }
        break;
      case "foe_beaten":
        for (const e of events) {
          if (e.type !== "foe_defeated" || e.escaped) continue;
          const m = data.monsters.find((x) => x.id === e.foe);
          if (!m || !t.tiers.includes(m.tier)) continue;
          out.push({ rule, sect: afterSect, words: { boss: m.name, sect: sectName(afterSect), city: cityName(deps, after.city) }, ...(t.firstOnly ? { once: `foe:${m.id}` } : {}) });
        }
        break;
      case "sect_joined":
        if (beforeSect === null && afterSect !== null) out.push({ rule, sect: afterSect, words: { sect: sectName(afterSect), city: cityName(deps, after.city) } });
        break;
      case "betrayal":
        for (const e of events) {
          if (e.type === "sect_left" && e.how === "betrayed") out.push({ rule, sect: e.sect, words: { sect: sectName(e.sect), city: cityName(deps, before.city) } });
        }
        break;
      case "egg_grade":
        for (const e of events) {
          if (e.type !== "egg_hatched") continue;
          const pet = data.pets.find((p) => p.id === e.pet);
          if (pet && t.grades.includes(pet.grade)) out.push({ rule, sect: afterSect, words: { pet: pet.name, sect: sectName(afterSect), city: cityName(deps, after.city) } });
        }
        break;
      case "ladder_top":
        break;
    }
  }
  return out;
}

const cityName = (deps: Deps, id: string): string => deps.data.world.cities.find((c) => c.id === id)?.name ?? "";

/** The announcements of a step: the hits turned into rows, each told as the player (alias when sealed). Undefined when nothing was met. */
export async function feedForStep(deps: Deps, accountId: string, name: string, city: string, hits: readonly Hit[]): Promise<FeedBatch | undefined> {
  if (hits.length === 0) return undefined;
  const list: Announcement[] = [];
  for (const h of hits) {
    const who = await whoIs(deps, accountId, name, h.sect);
    list.push({ kind: h.rule.kind, scope: scopeOf(h.rule.scope, city), who, words: h.words, ...(h.once !== undefined ? { once: h.once } : {}) });
  }
  return feedBatch(deps, list);
}

const scopeOf = (scope: FeedScope, city: string): Announcement["scope"] => (scope === "empire" ? "empire" : { city });

/**
 * A duel won that took the first place of a ladder: the announcements of the
 * rules whose trigger is ladder_top, for the duel's end to carry.
 */
export async function feedForLadderTop(deps: Deps, accountId: string, name: string, city: string, sect: string): Promise<FeedBatch | undefined> {
  const rules = feedOf(deps).rules.filter((r) => r.trigger.type === "ladder_top");
  if (rules.length === 0) return undefined;
  const sectName = deps.data.world.sects.find((s) => s.id === sect)?.name ?? "";
  const who = await whoIs(deps, accountId, name, sect);
  return feedBatch(
    deps,
    rules.map((r) => ({ kind: r.kind, scope: scopeOf(r.scope, city), who, words: { sect: sectName, city: cityName(deps, city), rank: feedOf(deps).words.top } })),
  );
}

// ---------------------------------------------------------------------------
// Reading

/** One announcement as the client gets it. No account id anywhere. */
export interface FeedEntry {
  id: number;
  at: number;
  kind: string;
  /** "empire", or "city" for one told in the viewer's city. */
  scope: "empire" | "city";
  text: string;
  by: { name: string; publicId: string | null } | null;
}

const intParam = (raw: string | null): number | null => {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

/** GET /api/feed?after=&before=&scope= */
export async function feed(request: Request, deps: Deps): Promise<Response> {
  const cfg = feedOf(deps);
  const url = new URL(request.url);
  const viewer = await optionalAuth(request, deps);
  const city = viewer?.run?.state.city ?? null;
  const scopeParam = url.searchParams.get("scope") ?? "all";
  const scopes = scopeParam === "empire" ? ["empire"] : scopeParam === "city" ? (city === null ? [] : [city]) : city === null ? ["empire"] : ["empire", city];
  const rows = scopes.length === 0 ? [] : await deps.store.feed.page({ scopes, after: intParam(url.searchParams.get("after")) ?? 0, before: intParam(url.searchParams.get("before")), limit: cfg.pageSize });
  const entries: FeedEntry[] = rows.map((r) => {
    const p = JSON.parse(r.payloadJson) as { text?: string; by?: FeedEntry["by"] };
    return { id: r.id, at: r.at, kind: r.kind, scope: r.scope === "empire" ? "empire" : "city", text: p.text ?? "", by: p.by ?? null };
  });
  return json(200, { ok: true, code: "ok", entries, pageSize: cfg.pageSize });
}
