// Which effect picture the screen lays over a beat of the fight, and which
// icon marks a status. One table, in the file the screen's work order names;
// the pictures themselves are called through the art registry like every other
// picture, and a beat whose picture is not registered still shakes, flashes and
// shows its number (the layer draws nothing for a missing one).
//
// The effect pictures are drawn on pure black and are laid with
// `mix-blend-mode: screen` (battle.css), so the black disappears.
import type { StepEvent } from "../../engine";

type Hit = Extract<StepEvent, { type: "fight_hit" }>;
export type ElementName = Hit["element"];
export type StatusName = Extract<StepEvent, { type: "fight_status" }>["status"];
export type ModStatName = Extract<StepEvent, { type: "fight_mod" }>["stat"];

export const FX_IDS = [
  "slash",
  "strike",
  "metal",
  "wood",
  "earth",
  "water",
  "fire",
  "roar",
  "claw",
  "poison",
  "guard",
  "heal",
  "ultimate",
  "interrupt",
] as const;
export type FxId = (typeof FX_IDS)[number];

export const FX_PATH: Readonly<Record<FxId, string>> = {
  slash: "ui/fx_slash.webp",
  strike: "ui/fx_strike.webp",
  metal: "ui/fx_metal.webp",
  wood: "ui/fx_wood.webp",
  earth: "ui/fx_earth.webp",
  water: "ui/fx_water.webp",
  fire: "ui/fx_fire.webp",
  roar: "ui/fx_roar.webp",
  claw: "ui/fx_claw.webp",
  poison: "ui/fx_poison.webp",
  guard: "ui/fx_guard.webp",
  heal: "ui/fx_heal.webp",
  ultimate: "ui/fx_ultimate.webp",
  interrupt: "ui/fx_interrupt.webp",
};

/** The picture of a move of this element; "none" has none of its own (see fxForPlayerHit). */
const BY_ELEMENT: Readonly<Record<ElementName, FxId | null>> = {
  metal: "metal",
  wood: "wood",
  earth: "earth",
  water: "water",
  fire: "fire",
  none: null,
};

export interface PlayerMove {
  /** The command was the plain attack (no skill). */
  plain: boolean;
  element: ElementName;
  /** A skill that can interrupt. */
  interrupt: boolean;
  /** A weapon is worn. */
  armed: boolean;
}

/** The player's blow: the plain attack is a slash with a weapon and a strike without; skills go by element. */
export function fxForPlayerHit(m: PlayerMove): FxId {
  if (m.plain) return m.armed ? "slash" : "strike";
  return BY_ELEMENT[m.element] ?? (m.interrupt ? "roar" : "strike");
}

/**
 * ON-03: the effect picture of a sect's own skill (world/sects.json `signature.effect`), or undefined
 * for any other skill. The screen draws it while it is registered, and the element's picture otherwise.
 */
export function sectEffectOf(sects: readonly { signature: { attack: string; guard: string; effect: string } }[], move: string): string | undefined {
  return sects.find((s) => s.signature.attack === move || s.signature.guard === move)?.signature.effect;
}

/** The opponent's blow: by element, and the claw for a move with none. */
export function fxForFoeHit(element: ElementName): FxId {
  return BY_ELEMENT[element] ?? "claw";
}

/** The colour of a damage number, by the element of the move. Tuned to read over the art (every number has a dark outline). */
export const ELEMENT_COLOR: Readonly<Record<ElementName | "heal" | "plain" | "poison", string>> = {
  metal: "#e8edf5",
  wood: "#8fe07a",
  earth: "#f0bd5a",
  water: "#74d4ff",
  fire: "#ff8a4a",
  none: "#fff4dc",
  heal: "#7dff9a",
  plain: "#fff4dc",
  poison: "#c995ff",
};

/** The icon of a status, from the registered pictures. */
export const STATUS_ICON: Readonly<Record<StatusName, string>> = {
  poison: "icon/st_poison.webp",
  burn: "icon/st_burn.webp",
  stun: "icon/st_stun.webp",
  slow: "icon/st_slow.webp",
  bind: "icon/st_bind.webp",
  blind: "icon/st_blind.webp",
  // ON-03: no pictures of their own yet; the nearest ones stand in.
  frost: "icon/st_slow.webp",
  silence: "icon/st_qi_turmoil.webp",
};

/** The icon of a raised or lowered stat; a stat with no picture shows its name only. */
export function modIcon(stat: ModStatName, value: number): string | null {
  const up = value >= 0;
  switch (stat) {
    case "atk":
      return up ? "icon/st_atk_up.webp" : "icon/st_atk_down.webp";
    case "def":
      return up ? "icon/st_def_up.webp" : "icon/st_def_down.webp";
    case "dodge":
      return up ? "icon/st_dodge_up.webp" : null;
    case "spd":
      return up ? null : "icon/st_slow.webp";
    default:
      return null;
  }
}

export const ELEMENT_ICON: Readonly<Record<ElementName, string>> = {
  metal: "icon/el_metal.webp",
  wood: "icon/el_wood.webp",
  earth: "icon/el_earth.webp",
  water: "icon/el_water.webp",
  fire: "icon/el_fire.webp",
  none: "icon/el_none.webp",
};
