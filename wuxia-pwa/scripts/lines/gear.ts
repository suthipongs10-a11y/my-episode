// Gear, the loadout and the belt: what the simulated players wear, which skills
// they set, which pills they carry. A piece is scored by the numbers it adds
// (an attack point is worth one, a defence point a little more, a special
// effect a fixed amount); the best piece of each slot is worn, and one is
// bought when it adds enough for its price.
import { equipmentBonus, type GameState } from "../../src/engine";
import { isEquipment } from "../../src/engine/derived";
import type { EquipmentItem, GameData, Item } from "../../src/schema";
import type { Agent } from "./agent";

/** What an equipment piece is worth in "attack points". */
export function gearScore(item: EquipmentItem): number {
  const b = item.bonus;
  let v = (b.atk ?? 0) + 1.2 * (b.def ?? 0) + 0.1 * (b.hp ?? 0) + 2 * (b.spd ?? 0) + 0.3 * (b.qiMax ?? 0);
  v += 8 * ((b.mind ?? 0) + (b.body ?? 0) + (b.qi ?? 0) + (b.wit ?? 0)) + 3 * (b.luck ?? 0);
  if (item.element !== undefined && item.element !== "none") v += 2;
  const sp = item.special;
  if (sp) {
    v += 6 * (sp.immune?.length ?? 0);
    v += 100 * (sp.dodge ?? 0);
    if (sp.seeIntent) v += 3;
    if (sp.interruptThreshold !== undefined) v += 3;
    v += 6 * (sp.qiPerTurn ?? 0);
  }
  return v;
}

const itemOf = (data: GameData, id: string): Item | undefined => data.items.find((i) => i.id === id);

/** The score of what is worn in a slot (0 for nothing). */
export function wornScore(a: Agent, slot: "weapon" | "armor" | "accessory"): number {
  const id = a.s.equipment[slot];
  const it = id === null ? undefined : itemOf(a.data, id);
  return it && isEquipment(it) ? gearScore(it) : 0;
}

/** Wears the best piece of each slot among those carried. Free. */
export function equipBest(a: Agent): void {
  for (const slot of ["weapon", "armor", "accessory"] as const) {
    let best: { id: string; v: number } | null = null;
    for (const id of Object.keys(a.s.bag)) {
      const it = itemOf(a.data, id);
      if (!it || !isEquipment(it) || it.kind !== slot) continue;
      const v = gearScore(it);
      if (best === null || v > best.v) best = { id, v };
    }
    if (best && best.v > wornScore(a, slot) + 1e-9 && a.s.equipment[slot] !== best.id) a.tryAct({ type: "equip", item: best.id });
  }
}

/** The order the skills fill the four slots. A skill that does not strike counts for a little. */
function skillScore(data: GameData, id: string): number {
  const s = data.skills.find((x) => x.id === id);
  if (!s || s.owner !== "player") return -1;
  if (s.mult !== null) return s.mult * (s.interrupt ? 1.3 : 1) * (s.ignoreDef ? 1.1 : 1);
  if (id === "s_stone_skin") return 1.1;
  if (id === "s_tree_breath") return 0.9;
  return 0.3;
}

/** The four best skills learned, set in the loadout. Free. */
export function setLoadout(a: Agent): void {
  const want = [...a.s.skills]
    .filter((id) => id !== "s_basic_strike" || a.s.skills.length < 3)
    .sort((x, y) => skillScore(a.data, y) - skillScore(a.data, x) || x.localeCompare(y))
    .slice(0, 4);
  for (let slot = 0; slot < 4; slot++) {
    const id = want[slot] ?? null;
    if (id !== null && a.s.loadout[slot] !== id) a.tryAct({ type: "set_skill", slot, skill: id });
  }
}

/** Healing, qi and cure pills carried go on the belt, one slot each. Free. */
export function setBelt(a: Agent): void {
  const want = ["pill_heal", "pill_qi", "pill_antidote"].filter((id) => a.count(id) > 0);
  want.forEach((id, slot) => {
    if (a.s.belt[slot] !== id) a.tryAct({ type: "set_belt", slot, item: id });
  });
}

/** The stats the worn gear adds, for the report. */
export function gearBonus(s: GameState, data: GameData) {
  return equipmentBonus(s, data);
}
