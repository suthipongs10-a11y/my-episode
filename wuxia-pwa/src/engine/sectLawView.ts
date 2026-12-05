// ON-03: what the screens show of a sect's own pieces, of leaving a sect and
// of the stigma. Every verdict comes from canDo(), every number from the data,
// so a screen never disagrees with the rules. The departure lines are the
// law's Thai lines (world/empire.json `law.lines`) with their %placeholders%
// filled; a screen shows them as they are, before asking to confirm.
import type { GameData, SectProfile } from "../schema";
import { type BonusStat, findItem, wornSet } from "./derived";
import { findPlayerSkill } from "./combat/numbers";
import type { Verdict } from "./results";
import { SECT_ART } from "./rules";
import { betrayals, betrayedSects, isOutlaw, lawOf, nextRedeemDay, skillsToSeal, stigmaFloor, stigmaMarkup } from "./sectLaw";
import type { GameState, SectDeparture } from "./state";
import { canDo } from "./step";
import { findSectProfile, sectSeen } from "./world";

/** A picture and what to show while it is not drawn yet. */
export interface ArtWithFallback {
  art: string;
  fallbackArt: string;
}

export interface SignatureSkillView extends ArtWithFallback {
  skill: string;
  /** The skill's battle effect (the sect's `effect`), and its element's effect as the fallback. */
  effect: ArtWithFallback;
  known: boolean;
  sealed: boolean;
  /** In the sect's exchange: points and the rank it needs (before the sect's markup; the exchange view has the price). */
  cost: number;
  rank: "outer" | "inner";
}

export interface SignatureItemView extends ArtWithFallback {
  item: string;
  worn: boolean;
}

export interface SignatureView {
  sect: string;
  attack: SignatureSkillView;
  guard: SignatureSkillView;
  weapon: SignatureItemView;
  robe: SignatureItemView;
  /** Given on passing the exam, never bought. */
  token: SignatureItemView;
  /** What the whole set (weapon, robe, token) adds, and whether it is worn now. */
  setBonus: Partial<Record<BonusStat, number>>;
  setWorn: boolean;
  /** The training room trains `stat` cheaper by `bonus` points a session, for its disciples. */
  room: { stat: string; bonus: number };
}

function skillView(state: GameState, data: GameData, profile: SectProfile, id: string, offer: { cost: number; rank: "outer" | "inner" }): SignatureSkillView {
  const element = findPlayerSkill(data, id)?.element ?? "none";
  return {
    skill: id,
    art: findPlayerSkill(data, id)?.art ?? profile.art.emblem,
    fallbackArt: profile.art.emblem,
    effect: { art: profile.signature.effect, fallbackArt: SECT_ART.effectOf(element) },
    known: state.skills.includes(id),
    sealed: state.sect.sealed.includes(id),
    cost: offer.cost,
    rank: offer.rank,
  };
}

function itemView(data: GameData, id: string, fallbackArt: string, worn: boolean): SignatureItemView {
  return { item: id, art: findItem(data, id)?.art ?? fallbackArt, fallbackArt, worn };
}

/** A sect's own pieces; null for an unknown sect, or the hidden one before this life has seen it. */
export function signatureView(state: GameState, data: GameData, sectId: string): SignatureView | null {
  const profile = findSectProfile(data, sectId);
  if (!profile || !sectSeen(state, profile)) return null;
  const sig = profile.signature;
  return {
    sect: profile.id,
    attack: skillView(state, data, profile, sig.attack, sig.offers.attack),
    guard: skillView(state, data, profile, sig.guard, sig.offers.guard),
    weapon: itemView(data, sig.weapon, profile.art.weapon ?? profile.art.emblem, state.equipment.weapon === sig.weapon),
    robe: itemView(data, sig.robe, profile.art.robe ?? profile.art.emblem, state.equipment.armor === sig.robe),
    token: itemView(data, sig.token, profile.art.token ?? profile.art.emblem, state.equipment.sectToken === sig.token),
    setBonus: { ...sig.setBonus },
    setWorn: wornSet(state, data)?.id === profile.id,
    room: { ...sig.room },
  };
}

// ---------------------------------------------------------------------------
// Leaving

export interface DepartureOption {
  how: SectDeparture;
  action: "sect_leave" | "sect_betray";
  verdict: Verdict;
  /** Every consequence, in Thai, in the law's order: what the screen lists before asking to confirm. */
  lines: string[];
}

export interface DepartureView {
  sect: string;
  options: DepartureOption[];
}

/** Fills the law's %name% placeholders; a name with no value stays as it is. */
export function fillLaw(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/%([a-zA-Z]+)%/g, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

const nameOfSkill = (data: GameData, id: string): string => findPlayerSkill(data, id)?.name ?? id;

/** Leaving the player's sect, both ways, with every consequence; null for someone in no sect. */
export function departureView(state: GameState, data: GameData): DepartureView | null {
  if (state.sect.rank === "none" || state.sect.id === null) return null;
  const profile = findSectProfile(data, state.sect.id);
  if (!profile) return null;
  const law = lawOf(data);
  const L = law.lines;
  const sealed = skillsToSeal(state, profile);
  const token = state.equipment.sectToken;
  const stigma = state.stigma + law.betray.stigma;
  const values = {
    sect: profile.name,
    points: state.contribution,
    token: token === null ? "" : (findItem(data, token)?.name ?? token),
    skills: sealed.map((s) => nameOfSkill(data, s)).join(" "),
    days: law.leave.waitDays,
    day: state.day + law.leave.waitDays,
    stigma,
    fame: law.betray.fame,
    percent: stigmaMarkup(data, stigma),
    floor: law.stigma.floorAfterRepeat,
  };
  const common = [
    L.rank,
    ...(state.contribution > 0 ? [L.points] : []),
    ...(token !== null ? [L.token] : []),
    ...(sealed.length > 0 ? [L.sealed] : []),
    L.noReturn,
  ];
  const leave = [...common, L.wait];
  const betray = [
    ...common,
    L.stigma,
    L.fame,
    L.nine,
    L.market,
    L.ladder,
    L.outlaw,
    fillLaw(L.redeem, { days: law.stigma.redeemDays }),
    ...(betrayals(state) + 1 > 1 ? [L.redeemFloor] : []),
  ];
  const option = (how: SectDeparture, action: DepartureOption["action"], lines: string[]): DepartureOption => ({
    how,
    action,
    verdict: canDo(state, data, { type: action }),
    lines: lines.map((l) => fillLaw(l, values)),
  });
  return { sect: profile.id, options: [option("left", "sect_leave", leave), option("betrayed", "sect_betray", betray)] };
}

// ---------------------------------------------------------------------------
// The stigma

export interface StigmaView {
  stigma: number;
  /** Percent every shop adds to its prices now. */
  markupPercent: number;
  betrayals: number;
  /** The stigma never falls below this. */
  floor: number;
  /** The day the next point is redeemed; null when none will be. */
  redeemDay: number | null;
  /** On the outlaws' board. */
  outlaw: boolean;
  /** The sects whose disciples may challenge the player whatever the rank. */
  hunters: string[];
  /** The sects this life left, in order, and how. */
  past: { sect: string; how: SectDeparture; day: number }[];
}

export function stigmaView(state: GameState, data: GameData): StigmaView {
  return {
    stigma: state.stigma,
    markupPercent: stigmaMarkup(data, state.stigma),
    betrayals: betrayals(state),
    floor: stigmaFloor(state, data),
    redeemDay: nextRedeemDay(state, data),
    outlaw: isOutlaw(state),
    hunters: betrayedSects(state),
    past: state.sect.past.map((p) => ({ sect: p.id, how: p.how, day: p.day })),
  };
}
