// P4-01 criterion 12: the economy table runs and its rows agree with what the
// data gives when worked out here by hand.
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { economyMarkdown, economyTables } from "../scripts/economy/rows";

const data = gameData;
const price = (id: string) => data.items.find((i) => i.id === id)?.price ?? 0;
const sell = (id: string) => Math.floor(price(id) / 2);

describe("criterion 12: the economy table", () => {
  const t = economyTables(data);

  it("prints every section from the real data", () => {
    const md = economyMarkdown(data);
    for (const h of ["## วัตถุดิบ", "## ปรุงยา", "## สั่งทำ", "## อสูร"]) expect(md).toContain(h);
    expect(t.materials).toHaveLength(data.items.filter((i) => i.kind === "material").length);
    expect(t.drops).toHaveLength(data.monsters.length);
  });

  it("a material's sell value and uses", () => {
    const fang = t.materials.find((m) => m.item === "mat_iron_fang");
    expect(fang).toEqual({ item: "mat_iron_fang", sell: sell("mat_iron_fang"), recipes: ["pill_antidote", "powder_repel"], crafts: ["w_fang_dagger"] });
  });

  it("a craft's total cost is the labour plus the materials sold raw", () => {
    const saber = t.crafts.find((c) => c.item === "w_flame_saber");
    const it = data.items.find((i) => i.id === "w_flame_saber");
    const craft = it && "craft" in it ? it.craft : undefined;
    const raw = (craft?.materials ?? []).reduce((a, m) => a + m.qty * sell(m.item), 0);
    expect(saber?.total).toBe((craft?.labor ?? 0) + raw);
    expect(saber?.total).toBe(150 + 2 * 35 + 45);
  });

  it("a brew's expected profit, and an opponent's drop value per win", () => {
    // pill_heal at level 1, mind 5: base 60 + 5 + 5, low fire +15 = 85%, full furnace 3 pills
    const heal = t.recipes.find((r) => r.recipe === "pill_heal")?.best[0];
    expect(heal).toMatchObject({ fire: "low", size: "full", chance: 85 });
    expect(heal?.profit).toBeCloseTo(0.85 * 3 * sell("pill_heal") - 3 * (sell("mat_spirit_herb") + sell("mat_snake_gall")), 9);
    // the flame tiger: fur x 0.6 and a mid core x 0.3, by day; x 1.25 at night
    const tiger = t.drops.find((d) => d.monster === "m09_tiger_flamestripe");
    expect(tiger?.day).toBeCloseTo(0.6 * sell("mat_flame_fur") + 0.3 * sell("mat_beast_core_mid"), 9);
    expect(tiger?.night).toBeCloseTo(0.75 * sell("mat_flame_fur") + 0.375 * sell("mat_beast_core_mid"), 9);
  });
});
