// ON-03a: the combat report of each sect's two skills. A realm 5 standard
// player (scripts/sim/tables.ts R5) with the wolf companion fights two
// reference opponents, 200 starting values each, three ways:
//   baseline  the market's earth pair (s_rock_fall to attack, s_stone_skin to guard), no sect gear
//   skills    the sect's attack and guard skill instead, the same gear
//   set       the sect's skills, wearing its weapon, robe and token
// One fixed policy for all: the guard skill on round 1 and every fourth round
// after, the attack skill whenever the qi allows, the plain attack otherwise.
// Writes docs/balance/sim_sect.md and .json; it measures, it tunes nothing.
//
//   npm run sect-sim
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beginFight, combatStats, type FightCommand, type GameState, newGame, runFight } from "../src/engine";
import type { FightView } from "../src/engine/combat/views";
import { newPetState } from "../src/engine/pet";
import type { GameData } from "../src/schema";
import { loadGameData } from "./sim/data";
import { PLAYERS } from "./sim/tables";

const OUT_DIR = fileURLToPath(new URL("../docs/balance/", import.meta.url));
const SEEDS = 200;
const FOES = ["m09_tiger_flamestripe", "h02_rival_disciple"] as const;
const BASE = { attack: "s_rock_fall", guard: "s_stone_skin" };
const GUARD_EVERY = 4;

type Config = "baseline" | "skills" | "set";
const CONFIGS: Config[] = ["baseline", "skills", "set"];
const CONFIG_NAME: Record<Config, string> = { baseline: "ไม่มีสำนัก", skills: "วิชาสำนัก", set: "วิชาสำนัก+ครบชุด" };

interface Result {
  wins: number;
  turns: number | null;
}

function playerFor(data: GameData, attack: string, guard: string, gear: { weapon: string; armor: string; token: string | null }): GameState {
  const spec = PLAYERS.R5;
  const s = newGame(data, { seed: 1, protagonist: "p_male" });
  s.realm = spec.realm;
  s.stats = { ...spec.stats };
  s.skills = ["s_basic_strike", attack, guard];
  s.loadout = [attack, guard, null, null];
  s.equipment = { weapon: gear.weapon, armor: gear.armor, accessory: null, sectToken: gear.token, relic: null };
  s.bag = { [gear.weapon]: 1, [gear.armor]: 1, ...(gear.token ? { [gear.token]: 1 } : {}) };
  s.belt = [null, null, null, null];
  s.location = "forest";
  s.slot = 1;
  s.pets = [newPetState("pet_wolf", s.day)];
  s.activePet = 1;
  for (const id of FOES) s.legacy.knowledge[id] = spec.knowledge;
  const max = combatStats(s, data);
  return { ...s, hp: max.maxHp, castingQi: max.maxCastingQi };
}

function chooser(attack: string, guard: string) {
  return (view: FightView): FightCommand => {
    const ok = (id: string) => view.skills.some((c) => c.skill?.id === id && c.verdict.ok);
    if ((view.round - 1) % GUARD_EVERY === 0 && ok(guard)) return { kind: "skill", skill: guard };
    if (ok(attack)) return { kind: "skill", skill: attack };
    return { kind: "attack" };
  };
}

function measure(data: GameData, base: GameState, foe: string, attack: string, guard: string): Result {
  let wins = 0;
  let turns = 0;
  for (let i = 1; i <= SEEDS; i++) {
    const b = beginFight({ ...base, rng: i * 7919 }, data, { opponents: [foe], kind: "scripted", depth: null });
    if (!b.ok) throw new Error(`${foe}: ${JSON.stringify(b.reason)}`);
    const r = runFight(b.state, data, chooser(attack, guard), 400);
    const ended = r.events.find((e) => e.type === "fight_ended");
    if (ended?.type === "fight_ended" && ended.outcome === "won") {
      wins++;
      turns += r.events.filter((e) => e.type === "fight_round").length;
    }
  }
  return { wins, turns: wins === 0 ? null : Math.round((turns / wins) * 10) / 10 };
}

function main(): void {
  const data = loadGameData();
  const spec = PLAYERS.R5;
  const plain = { weapon: spec.weapon, armor: spec.armor, token: null };
  const rows: { sect: string; name: string; attack: string; guard: string; results: Record<string, Record<Config, Result>> }[] = [];
  const baseline = Object.fromEntries(FOES.map((f) => [f, measure(data, playerFor(data, BASE.attack, BASE.guard, plain), f, BASE.attack, BASE.guard)]));
  for (const p of data.world.sects) {
    const sig = p.signature;
    const results: Record<string, Record<Config, Result>> = {};
    for (const foe of FOES) {
      results[foe] = {
        baseline: baseline[foe]!,
        skills: measure(data, playerFor(data, sig.attack, sig.guard, plain), foe, sig.attack, sig.guard),
        set: measure(data, playerFor(data, sig.attack, sig.guard, { weapon: sig.weapon, armor: sig.robe, token: sig.token }), foe, sig.attack, sig.guard),
      };
    }
    rows.push({ sect: p.id, name: p.name, attack: sig.attack, guard: sig.guard, results });
    console.log(p.name, FOES.map((f) => CONFIGS.map((c) => `${results[f]![c].turns ?? "–"}`).join("/")).join("  "));
  }
  const name = (id: string) => data.skills.find((s) => s.id === id)?.name ?? id;
  const foeName = (id: string) => data.monsters.find((m) => m.id === id)?.name ?? id;
  const cell = (r: Result) => `${r.turns ?? "–"} (${Math.round((r.wins / SEEDS) * 100)}%)`;
  const md = [
    "# รายงานการต่อสู้ของวิชาประจำสำนัก",
    "",
    "สร้างโดย `npm run sect-sim` (ON-03a) อย่าแก้ไฟล์นี้ด้วยมือ รันซ้ำบนข้อมูลเดิมได้ไฟล์เดิมทุกไบต์",
    "",
    `- ผู้เล่นมาตรฐานขั้น 5 (R5 ของ \`scripts/sim/tables.ts\`) มีลูกหมาป่าเงินเป็นสัตว์คู่กาย สู้กับคู่ต่อสู้อ้างอิงสองตัว ตัวละ ${SEEDS} ค่าตั้งต้น`,
    `- วิธีเล่นเดียวกันทุกแบบ: ใช้วิชาตั้งรับตาแรกและทุก ${GUARD_EVERY} ตาหลังจากนั้น ใช้วิชาโจมตีเมื่อลมปราณพอ นอกนั้นโจมตีธรรมดา`,
    `- ${CONFIG_NAME.baseline}: ศิลาถล่มกับกายศิลา (วิชาที่ตลาดขาย) อาวุธและชุดของ R5 / ${CONFIG_NAME.skills}: วิชาโจมตีและตั้งรับของสำนักแทน ของสวมใส่เดิม / ${CONFIG_NAME.set}: วิชาสำนัก ใส่อาวุธ ชุด และตราของสำนัก`,
    "- ตัวเลขคือจำนวนตาเฉลี่ยของการต่อสู้ที่ชนะ ในวงเล็บคืออัตราชนะ",
    "",
    `| สำนัก | วิชาโจมตี | วิชาตั้งรับ | ${FOES.flatMap((f) => CONFIGS.map((c) => `${foeName(f)}: ${CONFIG_NAME[c]}`)).join(" | ")} |`,
    `| --- | --- | --- | ${FOES.flatMap(() => CONFIGS.map(() => "---")).join(" | ")} |`,
    ...rows.map((r) => `| ${r.name} | ${name(r.attack)} | ${name(r.guard)} | ${FOES.flatMap((f) => CONFIGS.map((c) => cell(r.results[f]![c]))).join(" | ")} |`),
    "",
  ].join("\n");
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "sim_sect.md"), md);
  writeFileSync(join(OUT_DIR, "sim_sect.json"), JSON.stringify({ seeds: SEEDS, foes: FOES, rows }, null, 2) + "\n");
  console.log("เขียน docs/balance/sim_sect.md และ docs/balance/sim_sect.json แล้ว");
}

main();
