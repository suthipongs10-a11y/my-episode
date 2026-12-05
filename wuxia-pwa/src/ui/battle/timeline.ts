// Turns the events of one fight command into what the screen plays: beats, one
// after another, each with the events it makes visible, the things to draw, and
// the sentence it adds to the fight's log. Pure; no React, no timers.
//
// The engine answers a command with every event at once, in the order they
// happened. The player must see them in that order, not the last one: the card
// flies, the blow lands, the number rises, the bar runs down, then the
// opponent's turn. Nothing here decides what happened; it only decides how long
// to look at each thing.
//
// Timing: a beat is 0.2 to 0.6 s, an ultimate's release a little over 1 s in
// all, and a command's whole playback is squeezed to at most TURN_BUDGET_MS (or
// ULTIMATE_TURN_BUDGET_MS when the turn holds an ultimate). A blow that lands
// is two beats: a frozen impact (a "hold": everything on the stage stands still
// for STOP_MS, and it is never squeezed) and then the reaction.
import type { PetAbilityKind, StepEvent } from "../../engine";
import {
  hitLine,
  missLine,
  modLine,
  monsterNameOf,
  petFightLine,
  plain,
  STATUS_NAME,
  statusLine,
  type TextCtx,
  tickLine,
  turnLine,
} from "../text/thai";
import {
  type ElementName,
  type FxId,
  fxForFoeHit,
  fxForPlayerHit,
  STATUS_ICON,
} from "./fx";

/** A normal turn, both sides, frozen impacts included, never plays longer than this. */
export const TURN_BUDGET_MS = 2500;
/** A turn that holds an ultimate (its charge, its release or its blows). */
export const ULTIMATE_TURN_BUDGET_MS = 3200;
const MIN_BEAT_MS = 90;

/** How long the whole stage stands still when a blow lands: a plain blow, a heavy one (critical or element in favour), an ultimate's. */
export const STOP_MS = { plain: 60, heavy: 100, ultimate: 140 } as const;
/** The card (or the attack button) reaches its highest point this long after it leaves; the blow lands then. */
export const CAST_APEX_MS = 190;
/** The beast's own turn, before its blow or its shield or its fire is drawn. */
export const PET_ACT_MS = 340;
/** The opponent's lunge is at its nearest to the player this long after it starts. */
export const LUNGE_APEX_MS = 140;

export type Target = "foe" | "player";
export type Tone = ElementName | "heal" | "plain" | "poison";

/** One thing the screen draws or does during a beat. */
export type Cue =
  /** The player's card (slot) flies up at the opponent and back; null: the attack button. */
  | { kind: "cast"; slot: number | null }
  /** The opponent lunges at the player. */
  | { kind: "lunge" }
  /** `hit`: the picture is on the stage from its first frame, so the frozen impact shows it. */
  /** `art`: a picture of the move's own (a sect skill's effect) drawn in place of the stock one while it is registered. */
  | { kind: "fx"; target: Target; fx: FxId; big?: boolean; hit?: boolean; art?: string }
  | { kind: "number"; target: Target; text: string; tone: Tone; crit?: boolean; tags?: string[] }
  /** A word in place of a number: a miss, a dodge, a resisted status. */
  | { kind: "word"; target: Target; text: string; tone: Tone; big?: boolean }
  | { kind: "jolt"; target: Target; power: 1 | 2 }
  /** The opponent flashes white. */
  | { kind: "flash" }
  /** The stage leans in a little and comes back: a heavy blow only. */
  | { kind: "punch" }
  /** The protagonist's picture flashes red and is knocked back; harder for an ultimate. */
  | { kind: "hurt"; power: 1 | 2 }
  /** The whole screen shakes. */
  | { kind: "shake"; power: 1 | 2 }
  /** The edge of the screen flashes red. */
  | { kind: "edge" }
  /** A status icon rises beside a side. */
  | { kind: "icon"; target: Target; icon: string | null; label: string; change: "added" | "removed" }
  /** The opponent gathers a move: aura, a step forward. */
  | { kind: "charge"; ultimate: boolean }
  /** The warning band breaks. */
  | { kind: "breakBanner" }
  | { kind: "foeOut"; escaped: boolean }
  | { kind: "foeIn" }
  | { kind: "playerDown" }
  /** The shield stays up over the player for the rest of the command. */
  | { kind: "guardUp" }
  /** The companion beast takes its turn (P4-04): its picture in the player's row leaps, rears or spreads its wings. */
  | { kind: "petAct"; ability: PetAbilityKind };

export interface Beat {
  ms: number;
  /** A frozen impact: nothing on the stage moves for `ms`, and the beat is never squeezed. */
  hold?: boolean;
  /** The first time this kind of beat comes, the screen stops here until the player has read a hint. */
  gate?: "ultimate";
  /** Events that take effect at the start of this beat (hp, qi, statuses ...). */
  apply: StepEvent[];
  cues: Cue[];
  /** How many of the command's log entries are shown once this beat has started. */
  revealed: number;
}

export interface LogEntry {
  /** The sentence; the words between the emphasis marks are drawn in red (thai.ts `emphasis`). */
  text: string;
  /** Who it is about, for the colour of the line. */
  side: "player" | "foe" | "world";
}

/** What the planner needs to know that is not in the events. */
export interface PlanEnv {
  text: TextCtx;
  /** The slot of the loadout holding this skill; null when it is in none. */
  slotOf: (move: string) => number | null;
  /** The element and interrupt flag of a player skill, from the data. */
  skillOf: (move: string) => { element: ElementName; interrupt: boolean; effect?: string } | null;
  /** A weapon is worn. */
  armed: boolean;
}

// ---------------------------------------------------------------------------
// The log

/** A sentence that may be added to the one before it when they belong to the same action. */
const TAIL_LIMIT = 60;

interface Builder {
  entries: LogEntry[];
  /** For each entry, the index of the event that began it. */
  startsAt: number[];
}

/**
 * The log of a run of events: a sentence for each thing that matters, with a
 * status or a stat change that follows a blow added to that blow's sentence.
 * The same events always give the same sentences (round and event order are the
 * only variation), so a log built from a slice of a fight matches the whole.
 */
export function buildLog(events: readonly StepEvent[], env: PlanEnv): { entries: LogEntry[]; startsAt: number[] } {
  const b: Builder = { entries: [], startsAt: [] };
  let text = env.text;
  let round = 0;
  let nth = 0;
  let ultimate = false;
  let pending: { e: Extract<StepEvent, { type: "fight_turn" }>; at: number } | null = null;
  /** The last entry may take a tail: it came from a blow or a skill of the same action. */
  let open = false;

  const push = (line: string, at: number, side: LogEntry["side"], tails = false) => {
    b.entries.push({ text: line, side });
    b.startsAt.push(at);
    open = tails;
  };
  const tail = (line: string) => {
    const last = b.entries[b.entries.length - 1];
    if (open && last && plain(last.text).length + 1 + plain(line).length <= TAIL_LIMIT) {
      last.text = `${last.text} ${line}`;
      return true;
    }
    return false;
  };
  const flush = () => {
    if (pending) push(turnLine(pending.e, { ...text, ultimateHit: false }, round + nth), pending.at, pending.e.side, true);
    pending = null;
  };

  events.forEach((e, at) => {
    switch (e.type) {
      case "fight_started":
      case "foe_entered":
        flush();
        text = { ...text, foe: monsterNameOf(text.data, e.foe) };
        push(
          e.type === "fight_started" ? `${text.foe}ขวางทางเจ้า` : `${text.foe}อีกตัวพุ่งเข้ามา`,
          at,
          "world",
        );
        break;
      case "fight_round":
        flush();
        round = e.round;
        nth = 0;
        break;
      case "fight_turn":
        flush();
        open = false;
        ultimate = e.kind === "release" && e.ultimate;
        if (e.kind === "attack" || e.kind === "skill") pending = { e, at };
        else push(turnLine(e, text, round + nth), at, e.side, e.kind === "release");
        break;
      case "fight_hit": {
        // The sentence appears when the blow lands, not when the card is played.
        const side = pending?.e.side ?? e.by;
        pending = null;
        push(hitLine(e, { ...text, ultimateHit: ultimate }, round * 3 + nth++), at, side, true);
        break;
      }
      case "fight_miss": {
        const side = pending?.e.side ?? e.by;
        pending = null;
        push(missLine(e, text, round * 3 + nth++), at, side, false);
        break;
      }
      case "fight_status":
        if (!tail(statusLine(e, text))) {
          flush();
          push(statusLine(e, text), at, e.target, false);
        }
        break;
      case "fight_mod":
        if (!tail(modLine(e, text))) {
          flush();
          push(modLine(e, text), at, e.target, false);
        }
        break;
      case "fight_tick":
        flush();
        push(tickLine(e, text), at, e.target, false);
        break;
      case "fight_heal":
        flush();
        push(plain(`${e.target === "player" ? "เจ้า" : (text.foe ?? "คู่ต่อสู้")}ฟื้นเลือด ${e.amount}`), at, e.target, false);
        break;
      case "fight_interrupt":
        flush();
        push(
          e.success ? `เจ้าขัดจังหวะ${monsterMove(text, e.move)}ได้สำเร็จ!` : `แรงไม่พอจะขัดจังหวะ${monsterMove(text, e.move)}`,
          at,
          "player",
          false,
        );
        break;
      case "fight_phase":
        flush();
        push(`${text.foe ?? "คู่ต่อสู้"}คลั่ง พลังเปลี่ยนไป`, at, "foe", false);
        break;
      case "fight_stolen":
        flush();
        push(`${text.foe ?? "คู่ต่อสู้"}ฉกยาไปจากเข็มขัดของเจ้า`, at, "foe", false);
        break;
      case "fight_run":
        flush();
        push(e.success ? "เจ้าหนีพ้น" : "เจ้าหนีไม่พ้น", at, "player", false);
        break;
      case "foe_defeated":
        flush();
        push(
          e.escaped
            ? `${monsterNameOf(text.data, e.foe)}ยอมแพ้และหนีไป`
            : `เจ้าปราบ${monsterNameOf(text.data, e.foe)}ได้!`,
          at,
          "world",
          false,
        );
        break;
      case "fight_ended":
        flush();
        if (e.outcome === "lost") push("เจ้าพ่ายแพ้และหมดสติ", at, "world", false);
        break;
      default: {
        // P4-03 (temporary until P4-04 draws the beast): its actions as lines of the log.
        const line = petFightLine(e, text);
        if (line === null) break;
        if (e.type === "pet_act") {
          flush();
          push(line, at, "player", true);
        } else if (!tail(line)) {
          flush();
          push(line, at, "player", false);
        }
        break;
      }
    }
  });
  flush();
  return b;
}

/** The few words beside a status icon that rises over a side. */
function shortStatus(e: Extract<StepEvent, { type: "fight_status" }>): string {
  return e.change === "removed" ? `${STATUS_NAME[e.status]}หาย` : `ติด${STATUS_NAME[e.status]}`;
}

function monsterMove(c: TextCtx, id: string): string {
  const u = c.data.monsters.flatMap((m) => m.ultimates).find((x) => x.id === id);
  return u?.name ?? c.data.skills.find((s) => s.id === id)?.name ?? "ท่านั้น";
}

// ---------------------------------------------------------------------------
// The beats

interface Pending {
  apply: StepEvent[];
}

/**
 * The beats of one command's events. `entries` are the log sentences the events
 * add (the command's own, not the fight's earlier ones).
 */
export function planBeats(events: readonly StepEvent[], env: PlanEnv): { beats: Beat[]; entries: LogEntry[] } {
  const { entries, startsAt } = buildLog(events, env);
  const beats: Beat[] = [];
  const carry: Pending = { apply: [] };
  let ultimate = false;
  let foe = env.text;

  const revealedAt = (at: number) => startsAt.filter((s) => s <= at).length;

  const beat = (at: number, ms: number, cues: Cue[], own: StepEvent[] = [], extra: Partial<Beat> = {}) => {
    beats.push({ ms, apply: [...carry.apply, ...own], cues, revealed: revealedAt(at), ...extra });
    carry.apply = [];
  };
  /** The frozen impact before a blow: the picture of the blow is on the stage, and nothing moves. */
  const impact = (at: number, ms: number, cues: Cue[]) => {
    // Nothing is applied and no sentence is added while it stands still; the reaction beat that follows does both.
    beats.push({ ms, apply: [], cues, revealed: revealedAt(at - 1), hold: true });
  };

  events.forEach((e, at) => {
    switch (e.type) {
      case "fight_started":
        foe = { ...foe, foe: monsterNameOf(foe.data, e.foe) };
        break;
      case "foe_entered":
        foe = { ...foe, foe: monsterNameOf(foe.data, e.foe) };
        beat(at, 520, [{ kind: "foeIn" }], [e]);
        break;
      case "fight_round":
        // Silent: it takes effect with the beat that follows.
        carry.apply.push(e);
        break;
      case "fight_qi": {
        // The warmth of a firebird's breath is seen as the qi it gives back; every other change of qi is silent.
        const before = events[at - 1];
        if (before && before.type === "pet_act" && before.ability === "kindle" && e.delta > 0) {
          beat(at, 360, [{ kind: "number", target: "player", text: `+${e.delta}`, tone: "heal", tags: ["ลมปราณ"] }], [e]);
        } else carry.apply.push(e);
        break;
      }
      case "fight_turn": {
        ultimate = e.kind === "release" && e.ultimate;
        beat(at, ...turnBeat(e, env), [e], e.side === "foe" && e.ultimate && (e.kind === "charge" || e.kind === "gathering") ? { gate: "ultimate" } : {});
        break;
      }
      case "fight_hit": {
        const heavy = e.crit || e.advantage === "strong";
        if (e.by === "player") {
          const skill = e.move === null ? null : env.skillOf(e.move);
          const fx = fxForPlayerHit({
            plain: e.move === null,
            element: e.element,
            interrupt: skill?.interrupt ?? false,
            armed: env.armed,
          });
          const tags = [e.crit ? "คริติคอล!" : "", e.advantage === "strong" ? "ได้เปรียบธาตุ" : e.advantage === "weak" ? "เสียเปรียบธาตุ" : ""].filter(
            (t) => t !== "",
          );
          impact(at, heavy ? STOP_MS.heavy : STOP_MS.plain, [
            { kind: "fx", target: "foe", fx, hit: true, ...(skill?.effect ? { art: skill.effect } : {}) },
            { kind: "flash" },
          ]);
          beat(
            at,
            heavy ? 460 : 380,
            [
              { kind: "number", target: "foe", text: String(e.damage), tone: e.element, crit: e.crit, tags },
              { kind: "jolt", target: "foe", power: heavy ? 2 : 1 },
              ...(heavy ? ([{ kind: "punch" }] as Cue[]) : []),
            ],
            [e],
          );
        } else if (ultimate) {
          // The release beat already drew the ultimate's picture; each blow is a frozen impact, a number and a jolt.
          impact(at, STOP_MS.ultimate, [{ kind: "hurt", power: 2 }]);
          beat(
            at,
            220,
            [
              { kind: "number", target: "player", text: String(e.damage), tone: e.element, crit: e.crit, tags: e.crit ? ["คริติคอล!"] : [] },
              { kind: "jolt", target: "player", power: 2 },
              { kind: "shake", power: 2 },
              { kind: "edge" },
              { kind: "punch" },
            ],
            [e],
          );
        } else {
          impact(at, heavy ? STOP_MS.heavy : STOP_MS.plain, [
            { kind: "fx", target: "player", fx: fxForFoeHit(e.element), hit: true },
            { kind: "hurt", power: heavy ? 2 : 1 },
          ]);
          beat(
            at,
            360,
            [
              { kind: "number", target: "player", text: String(e.damage), tone: e.element, crit: e.crit, tags: e.guarded ? ["ตั้งรับ"] : e.crit ? ["คริติคอล!"] : [] },
              { kind: "jolt", target: "player", power: e.crit ? 2 : 1 },
              { kind: "edge" },
              { kind: "shake", power: heavy ? 2 : 1 },
              ...(heavy ? ([{ kind: "punch" }] as Cue[]) : []),
            ],
            [e],
          );
        }
        break;
      }
      case "fight_miss":
        beat(
          at,
          380,
          [
            {
              kind: "word",
              target: e.target,
              text: e.cause === "blind" ? "พลาด" : "หลบ",
              tone: "plain",
            },
          ],
          [e],
        );
        break;
      case "fight_status": {
        if (e.change === "added" || e.change === "removed") {
          // A status that is added is shown by its own chip, which pops (BattleParts); only a removal rises as a badge.
          beat(
            at,
            e.change === "added" ? 320 : 240,
            e.change === "added" ? [] : [{ kind: "icon", target: e.target, icon: STATUS_ICON[e.status], label: shortStatus(e), change: e.change }],
            [e],
          );
        } else {
          beat(at, 300, [{ kind: "word", target: "player", text: "ต้านทาน", tone: "plain" }], [e]);
        }
        break;
      }
      case "fight_mod": {
        // The stat that changed is shown by its own chip, which pops (BattleParts); no badge rises.
        const cues: Cue[] = [];
        if (e.stat === "def" && e.value > 0 && e.target === "player") cues.push({ kind: "fx", target: "player", fx: "guard" });
        beat(at, 300, cues, [e]);
        break;
      }
      case "fight_tick":
        beat(
          at,
          380,
          [
            { kind: "fx", target: e.target, fx: e.status === "poison" ? "poison" : "fire" },
            { kind: "number", target: e.target, text: String(e.damage), tone: e.status === "poison" ? "poison" : "fire" },
            { kind: "jolt", target: e.target, power: 1 },
          ],
          [e],
        );
        break;
      case "fight_heal":
        beat(
          at,
          460,
          [
            { kind: "fx", target: e.target, fx: "heal" },
            { kind: "number", target: e.target, text: `+${e.amount}`, tone: "heal" },
          ],
          [e],
        );
        break;
      case "fight_interrupt":
        if (e.success) {
          beat(
            at,
            800,
            [
              { kind: "fx", target: "foe", fx: "interrupt", big: true },
              { kind: "word", target: "foe", text: "ขัดจังหวะ!", tone: "plain", big: true },
              { kind: "breakBanner" },
              { kind: "shake", power: 1 },
              { kind: "flash" },
            ],
            [e],
          );
        } else {
          beat(at, 400, [{ kind: "word", target: "foe", text: "แรงไม่พอ", tone: "plain" }], [e]);
        }
        break;
      case "fight_phase":
        beat(
          at,
          800,
          [
            { kind: "flash" },
            { kind: "shake", power: 2 },
            { kind: "word", target: "foe", text: "คลั่ง!", tone: "fire", big: true },
          ],
          [e],
        );
        break;
      case "fight_stolen":
        beat(at, 400, [{ kind: "word", target: "player", text: "ถูกฉกยา", tone: "plain" }], [e]);
        break;
      case "fight_run":
        beat(at, 420, [{ kind: "word", target: "player", text: e.success ? "หนีพ้น!" : "หนีไม่พ้น", tone: "plain" }], [e]);
        break;
      case "foe_defeated":
        beat(
          at,
          700,
          [
            { kind: "foeOut", escaped: e.escaped },
            // The last blow lands harder: a shake and a flash before the opponent falls.
            ...(e.escaped
              ? []
              : ([
                  { kind: "shake", power: 1 },
                  { kind: "flash" },
                ] as Cue[])),
          ],
          [e],
        );
        break;
      case "fight_ended":
        if (e.outcome === "lost") beat(at, 700, [{ kind: "playerDown" }], [e]);
        else carry.apply.push(e);
        break;
      // P4-04: the beast's turn. Each of the three has its own picture frozen for a moment, like a blow of the player's.
      case "pet_act":
        beat(at, PET_ACT_MS, [{ kind: "petAct", ability: e.ability }], [e]);
        if (e.ability === "shield") {
          impact(at, STOP_MS.plain, [{ kind: "fx", target: "player", fx: "guard", hit: true }]);
        } else if (e.ability === "kindle") {
          impact(at, STOP_MS.plain, [
            { kind: "fx", target: "foe", fx: "fire", hit: true },
            { kind: "fx", target: "player", fx: "heal", hit: true },
          ]);
        }
        break;
      case "pet_hit":
        impact(at, STOP_MS.plain, [{ kind: "fx", target: "foe", fx: "claw", hit: true }, { kind: "flash" }]);
        beat(at, 380, [{ kind: "number", target: "foe", text: String(e.damage), tone: "none" }, { kind: "jolt", target: "foe", power: 1 }], [e]);
        break;
      case "pet_miss":
        beat(at, 320, [{ kind: "word", target: "foe", text: "หลบ", tone: "plain" }], [e]);
        break;
      case "pet_block":
        impact(at, STOP_MS.plain, [{ kind: "fx", target: "player", fx: "guard", hit: true }]);
        beat(
          at,
          420,
          [
            { kind: "number", target: "player", text: String(e.absorbed), tone: "plain", tags: ["รับแทน"] },
            ...(e.reflected > 0
              ? ([
                  { kind: "number", target: "foe", text: String(e.reflected), tone: "none", tags: ["สะท้อน"] },
                  { kind: "jolt", target: "foe", power: 1 },
                ] as Cue[])
              : []),
          ],
          [e],
        );
        break;
      default:
        break;
    }
  });
  if (carry.apply.length > 0) beats.push({ ms: 0, apply: carry.apply, cues: [], revealed: entries.length });
  // Whatever is left of the log shows by the end.
  const last = beats[beats.length - 1];
  if (last) last.revealed = entries.length;
  const hasUltimate = events.some((e) => e.type === "fight_turn" && e.ultimate);
  return { beats: compress(beats, hasUltimate ? ULTIMATE_TURN_BUDGET_MS : TURN_BUDGET_MS), entries };
}

/** Duration and cues of the beat a turn event starts. */
function turnBeat(e: Extract<StepEvent, { type: "fight_turn" }>, env: PlanEnv): [number, Cue[]] {
  if (e.side === "player") {
    switch (e.kind) {
      case "attack":
        return [CAST_APEX_MS, [{ kind: "cast", slot: null }]];
      case "skill":
        return [CAST_APEX_MS, [{ kind: "cast", slot: e.move === null ? null : env.slotOf(e.move) }]];
      case "guard":
        return [360, [{ kind: "guardUp" }, { kind: "fx", target: "player", fx: "guard" }]];
      case "dodge":
        return [320, [{ kind: "word", target: "player", text: "เตรียมหลบ", tone: "plain" }]];
      case "item":
        return [240, [{ kind: "word", target: "player", text: "กลืนยา", tone: "plain" }]];
      case "run":
        return [300, [{ kind: "word", target: "player", text: "หนี", tone: "plain" }]];
      case "stunned":
        return [360, [{ kind: "icon", target: "player", icon: STATUS_ICON.stun, label: "มึนงง", change: "added" }]];
      default:
        return [200, []];
    }
  }
  switch (e.kind) {
    case "attack":
    case "skill":
      return [LUNGE_APEX_MS, [{ kind: "lunge" }]];
    case "charge":
      return e.ultimate ? [900, [{ kind: "charge", ultimate: true }, { kind: "edge" }]] : [520, [{ kind: "charge", ultimate: false }]];
    case "gathering":
      return [360, [{ kind: "charge", ultimate: e.ultimate }]];
    case "release":
      return e.ultimate
        ? [
            620,
            [
              { kind: "lunge" },
              { kind: "fx", target: "player", fx: "ultimate", big: true },
              { kind: "shake", power: 2 },
              { kind: "edge" },
              { kind: "breakBanner" },
            ],
          ]
        : [LUNGE_APEX_MS, [{ kind: "lunge" }, { kind: "breakBanner" }]];
    case "stunned":
      return [360, [{ kind: "icon", target: "foe", icon: STATUS_ICON.stun, label: "มึนงง", change: "added" }]];
    case "taunt":
      return [420, [{ kind: "word", target: "foe", text: "หัวเราะเยาะ", tone: "plain" }]];
    case "wasted":
      return [300, [{ kind: "word", target: "foe", text: "สูญเปล่า", tone: "plain" }]];
    case "escape":
      return [500, [{ kind: "foeOut", escaped: true }]];
    default:
      return [200, []];
  }
}

/**
 * Squeezes a long command into the budget, keeping every beat at least
 * MIN_BEAT_MS. A frozen impact (`hold`) keeps its length: how long the stage
 * stands still is what tells a heavy blow from a light one.
 */
export function compress(beats: Beat[], budget = TURN_BUDGET_MS): Beat[] {
  const total = beats.reduce((sum, b) => sum + b.ms, 0);
  if (total <= budget) return beats;
  const fixed = beats.reduce((sum, b) => sum + (b.hold ? b.ms : 0), 0);
  const flexible = total - fixed;
  const f = flexible > 0 ? Math.max(0, budget - fixed) / flexible : 1;
  return beats.map((b) => (b.ms === 0 || b.hold ? b : { ...b, ms: Math.max(MIN_BEAT_MS, Math.floor(b.ms * f)) }));
}

export const totalMs = (beats: readonly Beat[]): number => beats.reduce((sum, b) => sum + b.ms, 0);

const REDUCED_BEAT_MS = 320;

/**
 * The beats for a player who asked for less motion: the numbers and the words
 * stay (each for a beat of its own), every picture, shake, flash, knock-back,
 * lean and frozen impact goes. The events each beat applies, its hint gate and
 * its log sentences are untouched, so the same things are shown and told.
 */
export function calmBeats(beats: readonly Beat[]): Beat[] {
  return beats.map((b) => {
    const keep = b.cues.filter((c) => c.kind === "number" || c.kind === "word");
    return { ...b, cues: keep, ms: b.hold ? 0 : keep.length > 0 ? REDUCED_BEAT_MS : 0 };
  });
}
