// The martial line (ยุทธ์): most slots go to hunting what the combat report
// calls safe for the player's realm, sitting practice takes the slots the body
// cannot spend on fighting, the elder's job pays the first coins. Money goes to
// a weapon and armour, healing pills, the house and the foundation pill.
import { type CraftOffer, craftLack, craftView } from "../../src/engine";
import type { Agent } from "./agent";
import {
  buyRound,
  type Candidate,
  dawnNews,
  type ErrandPhase,
  gearWishes,
  manualWishes,
  growthCandidates,
  huntCandidates,
  type LineKit,
  meditateCandidate,
  pillWishes,
  reserve,
  feedPet,
  seekCandidates,
  sellSurplus,
  tidy,
  useThings,
  workCandidate,
} from "./common";
import { gearScore, wornScore } from "./gear";

/** The piece the craftsman could make that beats what is worn by the most, with its materials. */
export function craftTarget(a: Agent): { offer: CraftOffer; delta: number } | null {
  let best: { offer: CraftOffer; delta: number } | null = null;
  for (const offer of craftView(a.s, a.data).offers) {
    const it = offer.item;
    if (offer.have > 0) continue;
    const delta = gearScore(it) - wornScore(a, it.kind);
    if (delta < 3) continue;
    // Only pieces the player has begun to gather for are kept for; the rest would be hoarded for nothing.
    const started = offer.materials.some((m) => m.have > 0);
    if (!started) continue;
    const ratio = delta / (offer.labor + 30);
    if (best === null || ratio > best.delta / (best.offer.labor + 30)) best = { offer, delta };
  }
  return best;
}

function keepMaterials(a: Agent): (id: string) => number {
  const target = craftTarget(a);
  const need = new Map<string, number>();
  for (const m of target?.offer.materials ?? []) need.set(m.item, m.qty);
  return (id) => need.get(id) ?? 0;
}

/** Orders a piece at the market once the materials and the fee are in hand. */
export function craftIfReady(a: Agent): void {
  const t = craftTarget(a);
  if (!t) return;
  if (a.s.coins - reserve(a) < t.offer.labor) return;
  if (craftLack(a.s, a.data, t.offer.item.id).length > 0) return;
  if (a.canAt("market", { type: "craft", item: t.offer.item.id }) && a.go("market")) a.act({ type: "craft", item: t.offer.item.id });
}

export const warrior: LineKit = {
  errands(a: Agent, phase: ErrandPhase): void {
    useThings(a);
    tidy(a);
    if (phase === "dawn") {
      dawnNews(a);
      return;
    }
    feedPet(a);
    sellSurplus(a, keepMaterials(a));
    craftIfReady(a);
    tidy(a);
    buyRound(
      a,
      0.5,
      (x) => [...pillWishes(x), ...gearWishes(x), ...manualWishes(x)],
      (w) => {
        if (w.item.startsWith("it_skill_manual")) a.tryAct({ type: "use_item", item: w.item });
      },
    );
  },

  candidates(a: Agent): Candidate[] {
    return [...growthCandidates(a, "body"), ...huntCandidates(a, 1.6), ...seekCandidates(a, 0.6), ...workCandidate(a), ...meditateCandidate(a)];
  },
};
