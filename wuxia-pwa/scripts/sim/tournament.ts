// The whole tournament (P4-02): the standard players of realms 4, 5 and 6 enter
// the sect's tournament and play every round through step(), exactly as a
// player would: the real rounds and opponents of the data, half of max hp back
// between rounds, casting qi not, no pills (an empty belt). Each player is
// measured twice: unprepared, and carrying qi pills that they take between
// rounds until the bar is full (the preparation the rule asks for). Each run
// uses seed 1, 2, 3 ... as the game's random state. No target: the reviewer
// tunes with it.
// Written to docs/balance/sim_tournament.md and .json, apart from the other
// reports, with the same rule: the same results always give the same bytes.
import type { GameData } from "../../src/schema";
import { type FightCommand, fightView, type GameState, step, type StepEvent } from "../../src/engine";
import { gearEffects } from "../../src/engine/combat/numbers";
import { POLICIES, type Seen } from "./policies";
import { standardPlayer } from "./run";
import { PLAYERS, type PlayerKey, ROUND_LIMIT } from "./tables";

/** The players measured: the right realms of the work order (gathering qi 1, 2, 3). */
export const TOURNAMENT_PLAYERS: PlayerKey[] = ["R4", "R5", "R6"];

/** What the prepared entrant carries and takes between rounds, and how many. */
export const PREPARED = { item: "pill_qi", count: 6 } as const;

type Place = "champion" | "runner_up" | "out";

export interface TournamentResultRow {
  player: PlayerKey;
  /** Qi pills carried in (0: unprepared). */
  pills: number;
  /** Median number of them taken over the runs. */
  pillsUsed: number | null;
  runs: number;
  places: Record<Place, number>;
  /** Runs that won round n (index n - 1). */
  roundsWon: number[];
  /** Median hp at the start of each round (fraction of max) over the runs that reached it; null when none did. */
  hpAtStart: (number | null)[];
  /** Median casting qi at the start of each round (fraction of max). */
  qiAtStart: (number | null)[];
}

function sectPlace(data: GameData): string {
  const place = data.locations.find((l) => l.sect !== undefined);
  if (!place?.sect) throw new Error("no place keeps a sect in locations.json");
  return place.id;
}

function rounds(data: GameData): string[] {
  return data.locations.find((l) => l.sect !== undefined)?.sect?.tournament.rounds ?? [];
}

/** The standard player of `key`, an outer disciple at the sect yard at dawn, knowing every opponent at the standard level. */
export function entrant(data: GameData, key: PlayerKey, seed: number, pills = 0): GameState {
  const s = standardPlayer(data, key, { night: false, item: null, foes: rounds(data) });
  if (pills > 0) s.bag = { ...s.bag, [PREPARED.item]: pills };
  s.location = sectPlace(data);
  s.slot = 0;
  s.sect = { ...s.sect, rank: "outer", servedDay: s.day };
  s.rng = seed;
  return s;
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.ceil(0.5 * s.length) - 1] ?? null;
};

/** Plays one tournament; returns the place, the rounds won and hp / qi at the start of each round. */
export function playTournament(
  data: GameData,
  key: PlayerKey,
  seed: number,
  pills = 0,
): { place: Place; won: number; hp: number[]; qi: number[]; used: number } {
  let s = entrant(data, key, seed, pills);
  let used = 0;
  const policy = POLICIES.aware;
  const hp: number[] = [];
  const qi: number[] = [];
  const mark = () => {
    const v = fightView(s, data);
    if (v) {
      hp.push(v.player.hp / v.player.maxHp);
      qi.push(v.player.castingQi / v.player.maxCastingQi);
    }
  };
  const go = (a: Parameters<typeof step>[2]) => {
    const r = step(s, data, a);
    if (!r.ok) throw new Error(`${JSON.stringify(a)} refused: ${JSON.stringify(r.reason)}`);
    s = r.state;
    return r.events;
  };
  let log: StepEvent[] = go({ type: "tournament_enter" });
  mark();
  for (let guard = 0; guard < ROUND_LIMIT * rounds(data).length; guard++) {
    if (s.fight) {
      const view = fightView(s, data);
      if (!view) break;
      const seen: Seen = { view, log, self: { weaponElement: gearEffects(s, data).weaponElement, qiStat: s.stats.qi } };
      let cmd: FightCommand = policy(seen);
      let r = step(s, data, { type: "fight", command: cmd });
      if (!r.ok) {
        cmd = { kind: "attack" };
        r = step(s, data, { type: "fight", command: cmd });
      }
      if (!r.ok) throw new Error(`fight refused: ${JSON.stringify(r.reason)}`);
      s = r.state;
      log = [...log, ...r.events];
      continue;
    }
    if (s.sect.tournament && !s.sect.tournament.fighting) {
      // The prepared entrant refills the bar between rounds; a refused pill (a full bar) ends it.
      while ((s.bag[PREPARED.item] ?? 0) > 0) {
        const before = s.castingQi;
        const r = step(s, data, { type: "use_item", item: PREPARED.item });
        if (!r.ok || r.state.castingQi === before) break;
        s = r.state;
        used += 1;
      }
      log = go({ type: "tournament_next" });
      mark();
      continue;
    }
    break;
  }
  const result = s.sect.result;
  if (result === "none") throw new Error(`seed ${seed}: the tournament did not end`);
  const won = result === "champion" ? rounds(data).length : result === "runner_up" ? rounds(data).length - 1 : hp.length - 1;
  return { place: result, won, hp, qi, used };
}

export function simulateTournament(data: GameData, runs: number): TournamentResultRow[] {
  const n = rounds(data).length;
  return [0, PREPARED.count].flatMap((pills) => TOURNAMENT_PLAYERS.map((player) => {
    const places: Record<Place, number> = { champion: 0, runner_up: 0, out: 0 };
    const roundsWon = Array.from({ length: n }, () => 0);
    const hp: number[][] = Array.from({ length: n }, () => []);
    const qi: number[][] = Array.from({ length: n }, () => []);
    const used: number[] = [];
    for (let seed = 1; seed <= runs; seed++) {
      const t = playTournament(data, player, seed, pills);
      used.push(t.used);
      places[t.place] += 1;
      for (let i = 0; i < t.won; i++) roundsWon[i] = (roundsWon[i] ?? 0) + 1;
      t.hp.forEach((x, i) => hp[i]?.push(x));
      t.qi.forEach((x, i) => qi[i]?.push(x));
    }
    return { player, pills, pillsUsed: pills > 0 ? median(used) : null, runs, places, roundsWon, hpAtStart: hp.map(median), qiAtStart: qi.map(median) };
  }));
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const r4 = (x: number | null) => (x === null ? null : Math.round(x * 1e4) / 1e4);

export function tournamentMarkdown(data: GameData, results: readonly TournamentResultRow[], runs: number): string {
  const foes = rounds(data).map((id) => data.monsters.find((m) => m.id === id)?.name ?? id);
  const out: string[] = [];
  out.push("# รายงานจำลอง: การประลองศิษย์ใหม่ทั้งสาย");
  out.push("");
  out.push("สร้างโดย `npm run sim` (P4-02) แยกจาก `sim_report.md` อย่าแก้ไฟล์นี้ด้วยมือ ไม่มีเป้า ผู้ตรวจรับใช้จูน");
  out.push("");
  out.push(`- ผู้เล่นมาตรฐานของ \`scripts/sim/tables.ts\` เป็นศิษย์นอก ลงประลองยามเช้าตรู่ เล่นทุกรอบผ่าน \`step()\` ด้วยวิธี "รู้ทัน" ${runs} รอบ ค่าตั้งต้นของตัวสุ่ม 1 ถึง ${runs}`);
  out.push(`- คู่ต่อสู้ตามลำดับ: ${foes.join(" แล้ว ")} รู้จักทุกตัวระดับ 2 ไม่มียาในเข็มขัด`);
  out.push("- ระหว่างรอบเลือดฟื้นครึ่งหนึ่งของเลือดสูงสุด ปราณไม่ฟื้น");
  const pill = data.items.find((i) => i.id === PREPARED.item);
  out.push(`- แถว "พกยา" คือผู้เล่นคนเดียวกันที่พก${pill?.name ?? PREPARED.item} ${PREPARED.count} เม็ด (เม็ดละ ${pill?.price ?? "?"} อีแปะ) แล้วกินระหว่างรอบจนปราณเต็ม ไม่กินระหว่างสู้`);
  out.push("");
  const who = (r: TournamentResultRow) => (r.pills > 0 ? `${PLAYERS[r.player].name} พกยา (ใช้ ${r.pillsUsed ?? 0} เม็ด)` : PLAYERS[r.player].name);
  out.push("| ผู้เล่น | ชนะเลิศ | รองชนะเลิศ | ตกรอบ | " + foes.map((f, i) => `ชนะรอบ ${i + 1} (${f})`).join(" | ") + " |");
  out.push("| --- | --- | --- | --- | " + foes.map(() => "---").join(" | ") + " |");
  for (const r of results) {
    out.push(
      `| ${who(r)} | ${pct(r.places.champion / r.runs)} | ${pct(r.places.runner_up / r.runs)} | ${pct(r.places.out / r.runs)} | ` +
        r.roundsWon.map((w) => pct(w / r.runs)).join(" | ") +
        " |",
    );
  }
  out.push("");
  out.push("เลือดและปราณเมื่อขึ้นเวทีแต่ละรอบ (ค่ากลาง ร้อยละของสูงสุด เฉพาะรอบที่ไปถึง)");
  out.push("");
  out.push("| ผู้เล่น | " + foes.map((_, i) => `รอบ ${i + 1} เลือด / ปราณ`).join(" | ") + " |");
  out.push("| --- | " + foes.map(() => "---").join(" | ") + " |");
  for (const r of results) {
    out.push(
      `| ${who(r)} | ` +
        r.hpAtStart.map((h, i) => (h === null ? "–" : `${pct(h)} / ${pct(r.qiAtStart[i] ?? 0)}`)).join(" | ") +
        " |",
    );
  }
  out.push("");
  return out.join("\n");
}

export function tournamentJson(results: readonly TournamentResultRow[], runs: number): string {
  const rows = results.map((r) => ({
    player: r.player,
    pills: r.pills,
    pillsUsed: r.pillsUsed,
    runs: r.runs,
    places: r.places,
    shares: {
      champion: r4(r.places.champion / r.runs),
      runner_up: r4(r.places.runner_up / r.runs),
      out: r4(r.places.out / r.runs),
    },
    roundsWon: r.roundsWon,
    hpAtStart: r.hpAtStart.map(r4),
    qiAtStart: r.qiAtStart.map(r4),
  }));
  return `${JSON.stringify({ runs, seeds: { first: 1, last: runs }, rows }, null, 2)}\n`;
}
