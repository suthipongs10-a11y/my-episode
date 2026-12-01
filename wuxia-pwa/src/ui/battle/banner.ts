// What the warning band over the stage says while the opponent gathers a move.
// Pure. The band tells the player, in one look, what is coming and what the
// three answers are (interrupt, guard, dodge) -- or that two of them are gone.
import type { ChargeView, MonsterCard, SkillCard } from "../../engine";
import { BATTLE_TEXT as T } from "../text/thai";

export interface BannerModel {
  title: string;
  sub: string;
  ultimate: boolean;
}

/** How many blows the card says the move has; null until the player knows enough of the opponent. */
export function hitsOf(card: MonsterCard, move: string): number | null {
  return card.ultimates?.find((u) => u.id === move)?.hits ?? null;
}

/** The answer the band offers, from the cards the engine marks as interrupts and whether they can be used. */
export function optionsText(charge: Pick<ChargeView, "interruptible">, cards: readonly SkillCard[]): string {
  if (!charge.interruptible) return T.banner.cannot;
  const interrupters = cards.filter((c) => c.interrupts);
  if (interrupters.some((c) => c.verdict.ok)) return T.banner.options;
  if (interrupters.length > 0) return T.banner.noQi;
  return T.banner.noCard;
}

export function bannerModel(charge: ChargeView, cards: readonly SkillCard[], card: MonsterCard): BannerModel {
  const hits = charge.ultimate ? hitsOf(card, charge.move) : null;
  const when = charge.landsNext ? T.banner.next : T.banner.later;
  const lead = [hits === null ? null : T.banner.hits(hits), when].filter((x) => x !== null).join(" ");
  return { title: charge.name, sub: `${lead} — ${optionsText(charge, cards)}`, ultimate: charge.ultimate };
}
