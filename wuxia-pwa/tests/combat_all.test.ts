// P2-01 acceptance 5: every one of the 22 opponents can be fought to the end,
// with 20 seeds each, within 200 rounds, by a weak and by a strong player,
// through step() and the fixed chooser.
// Acceptance 12: no opponent, skill or item id appears in the engine's logic
// (only as named constants in rules.ts), and the combat code has no bare numbers.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { beginFight, type GameState, runFight } from "../src/engine";
import { data, type PlayerSetup, player } from "./combat_helpers";

const SEEDS = Array.from({ length: 20 }, (_, i) => 1000 + i * 7919);

const PLAYERS: Record<string, PlayerSetup> = {
  novice: { realm: 1, bag: { pill_heal: 3 }, belt: ["pill_heal"] },
  master: {
    realm: 7,
    stats: { body: 8, qi: 9, mind: 7, wit: 7, luck: 6 },
    skills: ["s_iron_palm", "s_flame_fist", "s_lion_roar", "s_qi_needle"],
    loadout: ["s_iron_palm", "s_flame_fist", "s_lion_roar", "s_qi_needle"],
    equipment: { weapon: "w_jade_sword", armor: "a_sect_robe", accessory: "acc_wolf_fang_charm" },
    bag: { pill_heal: 5, pill_qi: 3, pill_antidote: 2, it_torch: 1 },
    belt: ["pill_heal", "pill_qi", "pill_antidote"],
  },
};

describe("acceptance 5: all 60 opponents (P4-02 added two, ON-08 the 36 regional beasts), 20 seeds, two players", () => {
  it("has 60 opponents", () => expect(data.monsters).toHaveLength(60)); // P4-02: the training dummy and the new disciple; ON-08: 36 regional beasts

  for (const [who, setup] of Object.entries(PLAYERS)) {
    it(`${who}: every fight ends without an error within 200 rounds`, () => {
      const rounds: number[] = [];
      for (const m of data.monsters) {
        for (const seed of SEEDS) {
          const s0: GameState = { ...player(setup, data, seed), rng: seed };
          const b = beginFight(s0, data, { opponents: [m.id], kind: "scripted", depth: null });
          expect(b.ok, `${m.id} seed ${seed}`).toBe(true);
          if (!b.ok) continue;
          const lastRound = { n: 0 };
          const r = runFight(b.state, data, undefined, 400);
          for (const e of r.events) if (e.type === "fight_round") lastRound.n = Math.max(lastRound.n, e.round);
          expect(r.finished, `${who} vs ${m.id} seed ${seed}`).toBe(true);
          expect(lastRound.n, `${who} vs ${m.id} seed ${seed}`).toBeLessThanOrEqual(200);
          expect(r.events.filter((e) => e.type === "fight_ended")).toHaveLength(1);
          rounds.push(lastRound.n);
        }
      }
      expect(rounds).toHaveLength(data.monsters.length * 20);
    });
  }
});

// ---------------------------------------------------------------------------

const root = fileURLToPath(new URL("..", import.meta.url));
const engineDir = join(root, "src/engine");

function listCode(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return listCode(full);
    return /\.ts$/.test(e.name) ? [full] : [];
  });
}

const stripComments = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

describe("acceptance 12: numbers and ids live in rules.ts and the data", () => {
  const files = listCode(engineDir).filter((f) => !f.endsWith("rules.ts"));
  const ids = [
    ...data.monsters.map((m) => m.id),
    ...data.monsters.flatMap((m) => m.ultimates.map((u) => u.id)),
    ...data.skills.map((s) => s.id),
    ...data.items.map((i) => i.id),
  ];

  it("no opponent, ultimate, skill or item id is written in the engine outside rules.ts", () => {
    const found: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, "utf8"));
      for (const id of ids) if (new RegExp(`["'\`]${id}["'\`]`).test(code)) found.push(`${relative(root, file)}: ${id}`);
    }
    expect(found).toEqual([]);
  });

  it("the combat code has no bare numbers but 0 and 1 (every other one is a named rule)", () => {
    const found: string[] = [];
    for (const file of listCode(join(engineDir, "combat"))) {
      const lines = stripComments(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, i) => {
        const code = line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
        for (const m of code.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)) {
          if (m[0] !== "0" && m[0] !== "1") found.push(`${relative(root, file)}:${i + 1} ${m[0]}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});
