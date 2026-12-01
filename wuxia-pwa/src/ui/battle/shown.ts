// What the fight screen shows at one moment of a command's playback.
//
// The store's state is already the end of the command. While the screen plays
// the beats it draws a `Shown`: it starts as the fight screen of the state
// before the command, and every event moves it by exactly what the event says
// (the hp an event carries, the status it adds). It never works anything out.
// When the playback ends, or is skipped, the screen draws the engine's own view
// again, so a skip can never leave it showing something the engine did not say.
import type { FightView, ModView, StatusView, StepEvent } from "../../engine";

export interface ChargeShown {
  move: string;
  ultimate: boolean;
}

export interface Shown {
  round: number;
  player: {
    hp: number;
    castingQi: number;
    statuses: StatusView[];
    mods: ModView[];
    /** The player has fallen. */
    down: boolean;
  };
  foe: {
    /** null while the foe's hp is not known (knowledge level 0). */
    hp: number | null;
    hpPercent: number;
    statuses: StatusView[];
    mods: ModView[];
    phase: number;
    /** A move being gathered; null when none. */
    charging: ChargeShown | null;
    /** Beaten, or gone. */
    gone: boolean;
    /** A new opponent stepped in: its name, picture and level are the end-of-command view's. */
    replaced: boolean;
  };
}

export function shownFromView(v: FightView): Shown {
  return {
    round: v.round,
    player: {
      hp: v.player.hp,
      castingQi: v.player.castingQi,
      statuses: v.player.statuses,
      mods: v.player.mods,
      down: false,
    },
    foe: {
      hp: v.foe.hp,
      hpPercent: v.foe.hpPercent,
      statuses: v.foe.statuses,
      mods: v.foe.mods,
      phase: v.foe.phase,
      charging: v.foe.charging ? { move: v.foe.charging.move, ultimate: v.foe.charging.ultimate } : null,
      gone: false,
      replaced: false,
    },
  };
}

const without = <T extends { status: string }>(list: T[], status: string) => list.filter((s) => s.status !== status);

/** The screen after `e`. The input is not changed. */
export function applyEvent(s: Shown, e: StepEvent, after: FightView | null): Shown {
  switch (e.type) {
    case "fight_round":
      return { ...s, round: e.round };
    case "fight_hit":
    case "fight_tick":
    case "fight_heal":
      return withHp(s, e.target, e.hp, e.hpPercent);
    case "fight_qi":
      return { ...s, player: { ...s.player, castingQi: e.castingQi } };
    case "fight_status": {
      const side = e.target;
      const list = side === "player" ? s.player.statuses : s.foe.statuses;
      let next = list;
      if (e.change === "added") next = [...without(list, e.status), { status: e.status, turns: e.turns }];
      else if (e.change === "removed") next = without(list, e.status);
      return side === "player" ? { ...s, player: { ...s.player, statuses: next } } : { ...s, foe: { ...s.foe, statuses: next } };
    }
    case "fight_mod": {
      const list = e.target === "player" ? s.player.mods : s.foe.mods;
      const next = [...list.filter((m) => m.stat !== e.stat), { stat: e.stat, value: e.value, turns: e.turns }];
      return e.target === "player" ? { ...s, player: { ...s.player, mods: next } } : { ...s, foe: { ...s.foe, mods: next } };
    }
    case "fight_turn":
      if (e.side !== "foe") return s;
      if (e.kind === "charge" && e.move !== null) return { ...s, foe: { ...s.foe, charging: { move: e.move, ultimate: e.ultimate } } };
      if (e.kind === "release") return { ...s, foe: { ...s.foe, charging: null } };
      return s;
    case "fight_interrupt":
      return e.success ? { ...s, foe: { ...s.foe, charging: null } } : s;
    case "fight_phase":
      return { ...s, foe: { ...s.foe, phase: e.phase } };
    case "foe_defeated":
      return { ...s, foe: { ...s.foe, gone: true, charging: null } };
    case "foe_entered":
      // The new opponent comes in at full hp; who it is comes from the view the command ended in.
      return {
        ...s,
        foe: {
          ...s.foe,
          gone: false,
          replaced: true,
          hp: after?.foe.maxHp ?? null,
          hpPercent: 100,
          statuses: [],
          mods: [],
          phase: 1,
          charging: null,
        },
      };
    case "fight_ended":
      return e.outcome === "lost" ? { ...s, player: { ...s.player, down: true } } : s;
    // P4-03: the beast's blow, or a blow it took and sent back, changes the foe's hp.
    case "pet_hit":
    case "pet_block":
      return withHp(s, "foe", e.hp, e.hpPercent);
    default:
      return s;
  }
}

function withHp(s: Shown, target: "player" | "foe", hp: number | null, hpPercent: number): Shown {
  if (target === "player") return { ...s, player: { ...s.player, hp: hp ?? s.player.hp } };
  return { ...s, foe: { ...s.foe, hp, hpPercent } };
}
