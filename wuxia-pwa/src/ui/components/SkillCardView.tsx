import type { SkillCard } from "../../engine";
import { ELEMENT_ICON } from "../battle/fx";
import { BATTLE_TEXT as T } from "../text/thai";
import { Art } from "./Art";

/** A skill of the player, as the engine's views carry it. */
export type PlayerSkillData = NonNullable<SkillCard["skill"]>;

/** "× 1.6" for a skill that attacks; null for one that does not. */
export function multText(skill: PlayerSkillData): string | null {
  return skill.mult === null ? null : `× ${skill.mult.toFixed(1)}`;
}

/** The multiplier as written when the engine worked it out for now: up to two decimals, no trailing zeros. */
const nowText = (m: number) => `× ${Number(m.toFixed(2))}`;

export interface MultView {
  text: string;
  /** Lowered or raised against the skill's own number (P3-09); null when equal. */
  dir: "down" | "up" | null;
  /** The skill's own number, "× 1.6", for the line that says it was changed. */
  base: string;
}

/**
 * What the card says of the multiplier. `now` is SkillCard.mult of the fight
 * view (qi stat and out-of-combat statuses included); without it the card is
 * out of a fight and shows the skill's own number.
 */
export function multView(skill: PlayerSkillData, now?: number | null): MultView | null {
  const base = multText(skill);
  if (base === null || skill.mult === null) return null;
  if (now === undefined || now === null || Math.abs(now - skill.mult) < 1e-9) return { text: base, dir: null, base };
  return { text: nowText(now), dir: now < skill.mult ? "down" : "up", base };
}

/** The skill's note without its leading multiplier (the card draws that on a line of its own). */
export function effectText(skill: PlayerSkillData): string {
  const rest = skill.desc.replace(/^×\s*[\d.]+\s*/, "").trim();
  // The red tag already says it can interrupt.
  return skill.interrupt ? rest.replace(/\s*ขัดจังหวะ\s*$/, "").trim() : rest;
}

export interface SkillCardProps {
  /** null: an empty slot. */
  skill: PlayerSkillData | null;
  /** Cannot be used now: drawn dim, and tapping it says why. */
  dim?: boolean;
  selected?: boolean;
  /** An interrupt the foe's gathered move can be stopped with: raised and glowing. */
  glow?: boolean;
  /** Flying at the opponent right now. */
  casting?: boolean;
  /** The player cannot press it now (the fight is playing). */
  busy?: boolean;
  /** The multiplier the engine says the skill hits with now (SkillCard.mult); leave out of a fight. */
  mult?: number | null;
  /** Plays the little rise when it appears (the interrupt card of a warning). */
  onPress: () => void;
  /** Called with the DOM node for the flight; unused by the loadout. */
  className?: string;
  ariaLabel?: string;
}

// One skill as a card: qi cost at the top left, element at the top right, the
// picture, the name, the short effect, and the interrupt tag. The same card is
// in the fight, in the loadout and in the expanded view's header.
export function SkillCardView({ skill, mult: now, dim, selected, glow, casting, busy, onPress, className, ariaLabel }: SkillCardProps) {
  const state = [
    skill === null ? "is-empty" : "",
    dim ? "is-dim" : "",
    selected ? "is-selected" : "",
    glow ? "is-glow" : "",
    casting ? "is-casting" : "",
    busy ? "is-busy" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  if (skill === null) {
    return (
      <button type="button" className={`skill-card ${state}`} aria-label={ariaLabel ?? T.slotEmpty} onClick={onPress}>
        <Art path="icon/ui_slot_empty.webp" alt="" className="card-img card-img-empty" />
        <span className="card-name">{T.slotEmpty}</span>
      </button>
    );
  }
  const mult = multView(skill, now);
  const effect = effectText(skill);
  return (
    <button
      type="button"
      className={`skill-card ${state}`}
      aria-label={ariaLabel ?? `${T.cardAria(skill.name, skill.qiCost)}${mult?.dir ? T.multChangedAria(mult.dir === "down", mult.text, mult.base) : ""}`}
      aria-pressed={selected ? true : undefined}
      aria-disabled={dim || busy ? true : undefined}
      onClick={onPress}
    >
      <span className="card-cost" aria-hidden="true">
        {skill.qiCost}
      </span>
      <span className="card-element" aria-hidden="true">
        <Art path={ELEMENT_ICON[skill.element]} alt="" className="card-el-img" />
      </span>
      <Art path={skill.art} alt="" className="card-img" />
      <span className="card-name">{skill.name}</span>
      <span className="card-effect">
        {mult ? (
          <em className={`card-mult${mult.dir ? ` is-${mult.dir}` : ""}`} data-mult={mult.text} data-dir={mult.dir ?? undefined}>
            {mult.text}
            {mult.dir ? (
              <span className="card-mult-arrow" aria-hidden="true">
                {mult.dir === "down" ? "▼" : "▲"}
              </span>
            ) : null}
          </em>
        ) : null}
        {effect ? <span className="card-note">{effect}</span> : null}
      </span>
      {skill.interrupt ? <span className="card-tag">{T.interruptTag}</span> : null}
    </button>
  );
}
