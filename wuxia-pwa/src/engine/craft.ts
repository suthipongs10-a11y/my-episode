// Crafting (P4-01, GDD 13): the market's craftsman makes a piece of gear from
// the materials the player brings and a labour fee. At once, no time, no
// failure. What a piece needs is its `craft` in items.json. A worn piece is
// never used as a material (as with event costs).
import type { EquipmentItem, GameData } from "../schema";
import { bagCapacity, bagUsed, countItem, findItem, isEquipment, wornSlot } from "./derived";
import type { StepContext } from "./handler";
import { changeCoins, changeItem } from "./mutate";
import type { CostLack, Reason } from "./results";
import type { GameState } from "./state";

/** The piece if the craftsman makes it, else undefined. */
export function craftable(data: GameData, id: string): (EquipmentItem & { craft: NonNullable<EquipmentItem["craft"]> }) | undefined {
  const item = findItem(data, id);
  return item && isEquipment(item) && item.craft ? (item as EquipmentItem & { craft: NonNullable<EquipmentItem["craft"]> }) : undefined;
}

/** Every piece the craftsman makes, in data order. */
export function craftables(data: GameData): (EquipmentItem & { craft: NonNullable<EquipmentItem["craft"]> })[] {
  return data.items.flatMap((i) => {
    const c = craftable(data, i.id);
    return c ? [c] : [];
  });
}

/** How many of `id` can be given up: what is carried, less the worn one. */
export function spareCount(state: GameState, id: string): number {
  return countItem(state, id) - (wornSlot(state, id) !== null ? 1 : 0);
}

/** What is short for making `id`: the fee, then each material, in data order. `[]` when all is there. */
export function craftLack(state: GameState, data: GameData, id: string): CostLack[] {
  const item = craftable(data, id);
  if (!item) return [];
  const out: CostLack[] = [];
  if (state.coins < item.craft.labor) out.push({ kind: "coins", need: item.craft.labor, have: state.coins });
  for (const m of item.craft.materials) {
    const have = spareCount(state, m.item);
    if (have < m.qty) out.push({ kind: "item", item: m.item, need: m.qty, have });
  }
  return out;
}

/** Whether the made piece would find no room: a new kind, with the bag still full once the materials are gone. */
function noRoom(state: GameState, data: GameData, id: string): boolean {
  const item = craftable(data, id);
  if (!item || countItem(state, id) > 0) return false;
  const freed = item.craft.materials.filter((m) => countItem(state, m.item) === m.qty).length;
  return bagUsed(state) - freed >= bagCapacity(state, data);
}

export function craftReason(state: GameState, data: GameData, id: string): Reason | null {
  if (!findItem(data, id)) return { code: "unknown_item", item: id };
  if (!craftable(data, id)) return { code: "not_craftable", item: id };
  const lacking = craftLack(state, data, id);
  if (lacking.length > 0) return { code: "cannot_pay", lacking };
  if (noRoom(state, data, id)) return { code: "bag_full", capacity: bagCapacity(state, data) };
  return null;
}

/** Makes the piece: materials and fee taken, the piece put in the bag. craftReason() returned null. */
export function doCraft(draft: GameState, data: GameData, id: string, ctx: StepContext): void {
  const item = craftable(data, id);
  if (!item) return;
  for (const m of item.craft.materials) changeItem(draft, m.item, -m.qty, ctx);
  changeCoins(draft, -item.craft.labor, ctx);
  changeItem(draft, id, 1, ctx);
  ctx.emit({ type: "crafted", item: id, labor: item.craft.labor });
}
