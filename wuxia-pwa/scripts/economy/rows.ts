// The economy table (P4-01 task 7): what each material is worth sold raw,
// brewed (with the chance of success at alchemy levels 1, 3 and 5) or crafted
// into gear, and what each opponent's drops are worth per win. Every number
// is computed from the data and the engine's own rule functions (the brewing
// chance, the shop's buy-back price, the drop chance); nothing is written in by
// hand. scripts/economy.ts prints it; the reviewer tunes P4-05 with it.
//
// Model (the same for every row):
//   - "sell" is what a shop pays: half the price (sellPrice);
//   - a brew is valued at the shop price of what it makes, times the expected
//     pills (chance x pills a success gives); its cost is the ingredients'
//     sell value (what the player gives up by not selling them raw);
//   - the player is of mind 5, without equipment; at each level the best of
//     the recipe's fire x size options (largest expected profit per brew) is
//     shown, and a brew takes one slot whatever its size;
//   - a drop is valued at its sell price; chances with luck 5, by day, and at
//     night (COMBAT.nightDrop), capped at 1.
import { ALCHEMY, alchemyLevel, brewChance, brewChanceParts, ingredientsFor, newGame, pillsMade, productOf, sellPrice } from "../../src/engine";
import { dropChance } from "../../src/engine/combat/formulas";
import { STAT_PIVOT } from "../../src/engine/rules";
import type { GameData, Item, Recipe } from "../../src/schema";

export const LEVELS = [1, 3, 5] as const;
const MIND = STAT_PIVOT;

const itemOf = (data: GameData, id: string): Item | undefined => data.items.find((i) => i.id === id);
/** What a shop pays for one; 0 when nothing buys it. */
export const sellValue = (data: GameData, id: string): number => {
  const it = itemOf(data, id);
  return it && it.story !== true ? (sellPrice(it) ?? 0) : 0;
};
const name = (data: GameData, id: string) => itemOf(data, id)?.name ?? id;
const xpAt = (level: number) => (level <= 1 ? 0 : (ALCHEMY.xpFor[level - 2] ?? 0));

// ---------------------------------------------------------------------------
// Brewing

export interface BrewBest {
  level: number;
  /** null when the recipe needs a higher level than this. */
  fire: string | null;
  size: string | null;
  choice: string | null;
  chance: number;
  /** Expected pills per brew. */
  pills: number;
  /** Expected coins per brew: chance x pills x product sell price, less the ingredients' sell value. */
  profit: number;
}

export interface RecipeRow {
  recipe: string;
  minSkill: number;
  /** Per option of the anyOf ingredient (one row per choice; null when there is none). */
  choice: string | null;
  product: string;
  productSell: number;
  /** The ingredients of one small brew, and their sell value. */
  inputs: { item: string; qty: number }[];
  inputSell: number;
  best: BrewBest[];
}

function brewRows(data: GameData): RecipeRow[] {
  const rows: RecipeRow[] = [];
  for (const r of data.recipes) {
    const choices = r.ingredients.flatMap((i) => ("anyOf" in i ? i.anyOf : []));
    for (const choice of choices.length > 0 ? choices : [null]) {
      const product = productOf(r, choice);
      const inputs = ingredientsFor(r, "small", choice);
      rows.push({
        recipe: r.id,
        minSkill: r.minSkill,
        choice,
        product,
        productSell: sellValue(data, product),
        inputs,
        inputSell: inputs.reduce((a, x) => a + x.qty * sellValue(data, x.item), 0),
        best: LEVELS.map((level) => bestAt(data, r, choice, level)),
      });
    }
  }
  return rows;
}

function bestAt(data: GameData, r: Recipe, choice: string | null, level: number): BrewBest {
  if (r.minSkill > level) return { level, fire: null, size: null, choice, chance: 0, pills: 0, profit: 0 };
  const s = newGame(data, { seed: 1, protagonist: "p_male" });
  s.alchemyXp = xpAt(level);
  s.stats = { ...s.stats, mind: MIND };
  if (alchemyLevel(s.alchemyXp) !== level) throw new Error(`level ${level} not reached`);
  let best: BrewBest | null = null;
  for (const fire of ["low", "mid", "high"] as const) {
    for (const size of r.single === true ? (["small"] as const) : (["small", "full"] as const)) {
      const chance = brewChance(brewChanceParts(s, data, r, fire));
      const pills = (chance / 100) * pillsMade(r, size, fire);
      const cost = ingredientsFor(r, size, choice).reduce((a, x) => a + x.qty * sellValue(data, x.item), 0);
      const profit = pills * sellValue(data, productOf(r, choice)) - cost;
      if (best === null || profit > best.profit) best = { level, fire, size, choice, chance, pills, profit };
    }
  }
  return best ?? { level, fire: null, size: null, choice, chance: 0, pills: 0, profit: 0 };
}

// ---------------------------------------------------------------------------
// Crafting

export interface CraftRow {
  item: string;
  materials: { item: string; qty: number }[];
  /** What the materials would fetch sold raw. */
  materialSell: number;
  labor: number;
  /** labor + materialSell: the coins the piece really costs a player who could have sold the materials. */
  total: number;
}

function craftRows(data: GameData): CraftRow[] {
  return data.items.flatMap((i) => {
    if ((i.kind !== "weapon" && i.kind !== "armor" && i.kind !== "accessory") || !i.craft) return [];
    const materialSell = i.craft.materials.reduce((a, m) => a + m.qty * sellValue(data, m.item), 0);
    return [{ item: i.id, materials: i.craft.materials, materialSell, labor: i.craft.labor, total: materialSell + i.craft.labor }];
  });
}

// ---------------------------------------------------------------------------
// Materials: every use side by side

export interface MaterialRow {
  item: string;
  sell: number;
  recipes: string[];
  crafts: string[];
}

function materialRows(data: GameData): MaterialRow[] {
  return data.items
    .filter((i) => i.kind === "material")
    .map((m) => ({
      item: m.id,
      sell: sellValue(data, m.id),
      recipes: data.recipes.filter((r) => r.ingredients.some((g) => ("item" in g ? g.item === m.id : g.anyOf.includes(m.id)))).map((r) => r.id),
      crafts: craftRows(data)
        .filter((c) => c.materials.some((x) => x.item === m.id))
        .map((c) => c.item),
    }));
}

// ---------------------------------------------------------------------------
// Drops per win

export interface DropRow {
  monster: string;
  tier: string;
  /** Expected sell value of the drops of one win, by day and at night. */
  day: number;
  night: number;
  /** Expected coins of one win (the middle of the range), 0 for none. */
  coins: number;
}

function dropRows(data: GameData): DropRow[] {
  return data.monsters.map((m) => {
    const value = (night: boolean) => m.drops.reduce((a, d) => a + dropChance(d.chance, STAT_PIVOT, night) * d.qty * sellValue(data, d.item), 0);
    return { monster: m.id, tier: m.tier, day: value(false), night: value(true), coins: m.coins ? (m.coins.min + m.coins.max) / 2 : 0 };
  });
}

// ---------------------------------------------------------------------------

export interface EconomyTables {
  materials: MaterialRow[];
  recipes: RecipeRow[];
  crafts: CraftRow[];
  drops: DropRow[];
}

export function economyTables(data: GameData): EconomyTables {
  return { materials: materialRows(data), recipes: brewRows(data), crafts: craftRows(data), drops: dropRows(data) };
}

const f1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
const FIRE: Record<string, string> = { low: "อ่อน", mid: "กลาง", high: "แรง" };
const SIZE: Record<string, string> = { small: "เล็ก", full: "เต็ม" };

export function economyMarkdown(data: GameData): string {
  const t = economyTables(data);
  const n = (id: string) => name(data, id);
  const out: string[] = [];
  out.push("# ตารางเศรษฐกิจ");
  out.push("");
  out.push("สร้างโดย `npx tsx scripts/economy.ts` (P4-01) จากข้อมูลจริง ขายได้ = ราคาที่ร้านรับซื้อ (ครึ่งราคา) ผู้ปรุงจิต 5 ไม่สวมของ");
  out.push("");
  out.push("## วัตถุดิบ: ขายดิบ หรือใช้ทำอะไรได้");
  out.push("");
  out.push("| วัตถุดิบ | ขายได้ | ปรุงเป็น | สั่งทำเป็น |");
  out.push("| --- | --- | --- | --- |");
  for (const m of t.materials) {
    out.push(`| ${n(m.item)} (${m.item}) | ${m.sell} | ${m.recipes.map(n).join(", ") || "–"} | ${m.crafts.map(n).join(", ") || "–"} |`);
  }
  out.push("");
  out.push("## ปรุงยา: กำไรคาดหวังต่อการปรุงหนึ่งครั้ง (หนึ่งยาม)");
  out.push("");
  out.push("ต้นทุน = มูลค่าขายของวัตถุดิบที่ใส่ แต่ละระดับฝีมือเลือกไฟและขนาดที่กำไรคาดหวังสูงสุด ช่องว่าง: ฝีมือยังไม่ถึง");
  out.push("");
  out.push("| สูตร | ฝีมือขั้นต่ำ | วัตถุดิบหนึ่งชุด | มูลค่าวัตถุดิบ | ได้ | ขายยาได้ | ระดับ 1 | ระดับ 3 | ระดับ 5 |");
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of t.recipes) {
    const cell = (b: BrewBest) =>
      b.fire === null ? "–" : `${f1(b.profit)} (ไฟ${FIRE[b.fire]} ${SIZE[b.size ?? ""]} ${b.chance}% ${f1(b.pills)} เม็ด)`;
    out.push(
      `| ${n(r.recipe)}${r.choice ? ` + ${n(r.choice)}` : ""} | ${r.minSkill} | ${r.inputs.map((x) => `${n(x.item)} ${x.qty}`).join(" ")} | ${r.inputSell} | ${n(r.product)} | ${r.productSell} | ${r.best.map(cell).join(" | ")} |`,
    );
  }
  out.push("");
  out.push("## สั่งทำ: ต้นทุนรวม");
  out.push("");
  out.push("| ของ | วัตถุดิบ | มูลค่าขายของวัตถุดิบ | ค่าแรง | ต้นทุนรวม |");
  out.push("| --- | --- | --- | --- | --- |");
  for (const c of t.crafts) {
    out.push(`| ${n(c.item)} | ${c.materials.map((m) => `${n(m.item)} ${m.qty}`).join(" ")} | ${c.materialSell} | ${c.labor} | ${c.total} |`);
  }
  out.push("");
  out.push("## อสูร: มูลค่าของที่ตกเฉลี่ยต่อการชนะหนึ่งครั้ง");
  out.push("");
  out.push("| อสูร | ชั้น | กลางวัน | ยามค่ำ | อีแปะเฉลี่ย |");
  out.push("| --- | --- | --- | --- | --- |");
  for (const d of t.drops) {
    const m = data.monsters.find((x) => x.id === d.monster);
    out.push(`| ${m?.name ?? d.monster} (${d.monster}) | ${d.tier} | ${f1(d.day)} | ${f1(d.night)} | ${d.coins === 0 ? "–" : f1(d.coins)} |`);
  }
  out.push("");
  return out.join("\n");
}
