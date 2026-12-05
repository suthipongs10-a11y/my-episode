// ON-08: the regional beasts measured against the home forest. For one city,
// every wild beast of its forest is fought by the player of its tier and depth
// (tables.ts CITY_PLAYERS); the home city's beasts of the same tier and depth
// are fought by the same player; the two mean win rates are compared.
import type { GameData, Monster } from "../../src/schema";
import { judgedRate, makeRow, type RowResult, simulateRow } from "./run";
import { CITY_FLAG, CITY_PLAYERS, HOME_CITY, HOME_EXTRA, type PlayerKey } from "./tables";

export interface CityGroup {
  /** "tier:depth" */
  group: string;
  player: PlayerKey;
  home: RowResult[];
  city: RowResult[];
  homeWin: number;
  cityWin: number;
  homeRounds: number;
  cityRounds: number;
  /** The city's mean win rate is further than CITY_FLAG from the home city's. */
  flagged: boolean;
}

/** The forest depth `m` roams in `city`, or null. */
function depthIn(m: Monster, city: string): number | null {
  const h = m.habitats.find((x) => x.location === "forest" && x.city === city);
  return h?.depth ?? null;
}

/** The wild beasts of `city`'s forest, by "tier:depth". */
function beastsOf(data: GameData, city: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of data.monsters) {
    if (m.spawn !== "wild") continue;
    const depth = depthIn(m, city);
    if (depth === null) continue;
    const key = `${m.tier}:${depth}`;
    out.set(key, [...(out.get(key) ?? []), m.id]);
  }
  return out;
}

const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

export function cityIds(data: GameData): string[] {
  return data.world.cities.map((c) => c.id).filter((id) => id !== HOME_CITY);
}

export function simulateCity(data: GameData, city: string, runs: number): CityGroup[] {
  const home = beastsOf(data, HOME_CITY);
  for (const [key, extra] of Object.entries(HOME_EXTRA)) home.set(key, [...(home.get(key) ?? []), ...extra]);
  const own = beastsOf(data, city);
  if (own.size === 0) throw new Error(`no wild beast of "${city}" in monsters.json`);
  const play = (foes: string[], player: PlayerKey) =>
    foes.map((foe) => simulateRow(data, makeRow(data, foe, { player, policy: "aware", target: null }, "main", false, null), runs));
  return Object.entries(CITY_PLAYERS).flatMap(([group, player]) => {
    const foes = own.get(group) ?? [];
    if (foes.length === 0) return [];
    const h = play(home.get(group) ?? [], player);
    const c = play(foes, player);
    const homeWin = mean(h.map(judgedRate));
    const cityWin = mean(c.map(judgedRate));
    return [
      {
        group,
        player,
        home: h,
        city: c,
        homeWin,
        cityWin,
        homeRounds: mean(h.map((r) => r.rounds.p50)),
        cityRounds: mean(c.map((r) => r.rounds.p50)),
        flagged: Math.abs(cityWin - homeWin) > CITY_FLAG,
      },
    ];
  });
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function cityText(data: GameData, city: string, groups: readonly CityGroup[]): string {
  const name = data.world.cities.find((c) => c.id === city)?.name ?? city;
  const lines = [`${name} (${city}) เทียบกับเมืองบ้าน ${HOME_CITY}`];
  for (const g of groups) {
    const diff = g.cityWin - g.homeWin;
    lines.push(
      `  ${g.group.padEnd(9)} ${g.player.padEnd(3)} บ้าน ${pct(g.homeWin).padStart(6)} (${g.homeRounds.toFixed(1)} ตา)  เมืองนี้ ${pct(g.cityWin).padStart(6)} (${g.cityRounds.toFixed(1)} ตา)  ต่าง ${(diff * 100).toFixed(1).padStart(5)}${g.flagged ? "  <- เกินเกณฑ์" : ""}`,
    );
    for (const r of g.home) lines.push(`      บ้าน ${r.row.foe.padEnd(28)} ${pct(judgedRate(r)).padStart(6)}  ${r.rounds.p50} ตา`);
    for (const r of g.city) lines.push(`      ที่นี่ ${r.row.foe.padEnd(27)} ${pct(judgedRate(r)).padStart(6)}  ${r.rounds.p50} ตา`);
  }
  return lines.join("\n");
}
