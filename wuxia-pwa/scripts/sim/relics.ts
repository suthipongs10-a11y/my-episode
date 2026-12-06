// ON-07a: does a legend relic carry its holder past a whole stage? For every
// legend relic, a disciple of its sect who wears it duels a disciple of the
// same sect one major stage higher (the first realm of the next stage) who
// wears none. Both sides are otherwise alike: the same core stats, the same
// four skills, the sect's weapon, robe and token. The duel is the arena's own
// (beginDuel / duelTurn): the challenger's game against the other's shadow.
// Each pair is fought both ways round (either side seated as the challenger),
// `runs` duels each way, seeds 1 .. runs, with and without the relic.
//
// Two methods, each its own set of rows:
//   - "mirror" (the measure of the work order's criterion 4, as the owner
//     ruled on 2026-12-06): the SAME AI plays both seats. The shadow is played
//     by the opponent AI as always; the challenger is played by `mirror`, the
//     same rules in the player's seat: its relic's opening first while it can,
//     else a uniform pick among the plain attack and every skill it may use
//     now, and a skill that costs qi rests `duel.skillCooldown` turns after use.
//   - "arena": the challenger is played by the "aware" policy, as in a real
//     challenge. Kept for reference: the challenger's edge in this seat is
//     large and is ON-05's to fix, not this report's.
// A duel that runs out of rounds is a draw: a win for neither side.
// The work order's bar: the higher side, with no relic, wins at least 60%,
// measured by "mirror", for every pair whose baseline (no relic on either side)
// already reaches the bar. A pair whose baseline is under it is reported as it
// is: that is the duel's balance, not the relic's.
// Written to docs/balance/sim_relic.md and .json; the same results always give
// the same bytes.
import type { GameData, Relic } from "../../src/schema";
import {
  beginDuel,
  combatStats,
  createRng,
  duelData,
  duelFoe,
  duelTurn,
  type FightCommand,
  type FightView,
  fightView,
  type GameState,
  newGame,
  newSectState,
  shadowOf,
  type StepEvent,
} from "../../src/engine";
import { gearEffects } from "../../src/engine/combat/numbers";
import { POLICIES, type Seen } from "./policies";

/** The pairs: the relic holder's realm, and the realm of the side one stage higher. */
export const RELIC_PAIRS: readonly { low: number; high: number }[] = [
  { low: 3, high: 4 },
  { low: 6, high: 7 },
];
/** The work order's bar for the higher side. */
export const RELIC_BAR = 0.6;
export const RELIC_METHODS = ["mirror", "arena"] as const;
export type RelicMethod = (typeof RELIC_METHODS)[number];
/** The method criterion 4 is judged by. */
export const RELIC_MEASURE: RelicMethod = "mirror";
/** The core stats of both sides. */
const STATS = { body: 8, qi: 8, mind: 8, wit: 8, luck: 8 } as const;
/** The two skills besides the sect's attack and guard. */
const OTHER_SKILLS = ["s_iron_palm", "s_lion_roar"] as const;
const ROUND_CAP = 200;

/** A disciple of `relic.sect` at `realm`, wearing the sect's set, and the relic when `withRelic`. */
export function relicDuelist(data: GameData, relic: Relic, realm: number, withRelic: boolean): GameState {
  const sect = data.world.sects.find((x) => x.id === relic.sect);
  if (!sect) throw new Error(`${relic.id}: a legend relic of no sect cannot be measured here`);
  const sig = sect.signature;
  const s = newGame(data, { seed: 1, protagonist: "p_male", city: sect.city });
  s.realm = realm;
  s.stats = { ...STATS };
  s.sect = { ...newSectState(), id: sect.id, rank: "inner" };
  s.skills = ["s_basic_strike", sig.attack, sig.guard, ...OTHER_SKILLS];
  s.loadout = [sig.attack, sig.guard, ...OTHER_SKILLS];
  s.bag = { [sig.weapon]: 1, [sig.robe]: 1, [sig.token]: 1, ...(withRelic ? { [relic.id]: 1 } : {}) };
  s.equipment = { weapon: sig.weapon, armor: sig.robe, accessory: null, sectToken: sig.token, relic: withRelic ? relic.id : null };
  s.belt = [null, null, null, null];
  const max = combatStats(s, data);
  s.hp = max.maxHp;
  s.castingQi = max.maxCastingQi;
  return s;
}

/**
 * The opponent AI's rules, played from the player's seat. `opening` is the
 * skill whose relic opening is still to come (null: none). Its own random
 * stream, so the fight's stream is drawn exactly as the engine draws it.
 */
export function mirrorPlayer(data: GameData, opening: string | null, seed: number): (view: FightView) => FightCommand {
  const rng = createRng(seed * 7919 + 17);
  const rest = data.world.empire.arena.duel.skillCooldown;
  const ready: Record<string, number> = {};
  let turn = 0;
  let opened = opening === null;
  return (view) => {
    turn += 1;
    const usable = view.skills.flatMap((c) => (c.skill !== null && c.verdict.ok && (ready[c.skill.id] ?? 0) <= turn ? [c.skill] : []));
    let pick = !opened ? usable.find((s) => s.id === opening) : undefined;
    if (pick) opened = true;
    else {
      const id = rng.pick(["attack", ...usable.map((s) => s.id)], () => 1) ?? "attack";
      pick = usable.find((s) => s.id === id);
    }
    if (!pick) return { kind: "attack" };
    if (pick.qiCost > 0) ready[pick.id] = turn + rest + 1;
    return { kind: "skill", skill: pick.id };
  };
}

type Result = "challenger" | "target" | "draw";

/** The skill a relic's opening rides on, for the side that wears it (null: none). */
function openingSkill(data: GameData, s: GameState): string | null {
  const relic = s.equipment.relic === null ? undefined : data.relics.find((r) => r.id === s.equipment.relic);
  const sect = s.sect.id;
  if (!relic || (relic.sect !== undefined && relic.sect !== sect)) return null;
  const a = relic.awakens.find((x) => s.loadout.includes(x.skill) && x.form.mods.some((m) => m.kind === "opening" && m.value > 0));
  return a?.skill ?? null;
}

/** One duel, `challenger` against the shadow of `target`, played to its end. */
export function relicDuel(data: GameData, challenger: GameState, target: GameState, seed: number, method: RelicMethod = "arena"): Result {
  const foe = duelFoe(shadowOf(target, data, "เงา"), data, "char/p_male.webp");
  const begun = beginDuel(challenger, data, foe, seed);
  if (!begun.ok) throw new Error(`the duel did not begin: ${JSON.stringify(begun.reason)}`);
  let s = begun.state;
  let log: StepEvent[] = [...begun.events];
  const ddata = duelData(data, foe);
  const mirror = method === "mirror" ? mirrorPlayer(data, openingSkill(data, challenger), seed) : null;
  for (let i = 0; i < ROUND_CAP && s.fight; i++) {
    const view = fightView(s, ddata);
    if (!view) break;
    let cmd: FightCommand;
    if (mirror) cmd = mirror(view);
    else {
      const seen: Seen = { view, log, self: { weaponElement: gearEffects(s, ddata).weaponElement, qiStat: s.stats.qi } };
      cmd = POLICIES.aware(seen);
    }
    let r = duelTurn(s, data, foe, cmd);
    if (!r.ok) r = duelTurn(s, data, foe, { kind: "attack" });
    if (!r.ok) throw new Error(`fight refused: ${JSON.stringify(r.reason)}`);
    s = r.state;
    log = [...log, ...r.events];
    const end = r.events.find((e) => e.type === "fight_ended");
    if (end && end.type === "fight_ended") {
      if (end.outcome === "won" || end.outcome === "foe_fled") return "challenger";
      if (end.outcome === "time_up") return "draw";
      return "target";
    }
  }
  return "draw";
}

export interface RelicRow {
  relic: string;
  method: RelicMethod;
  low: number;
  high: number;
  /** The lower side wears the relic (false: the baseline, no relic on either side). */
  worn: boolean;
  /** Who challenged: the lower side (the relic holder), or the higher side. */
  challenger: "holder" | "higher";
  runs: number;
  higherWins: number;
  holderWins: number;
  draws: number;
}

export function simulateRelics(data: GameData, runs: number, methods: readonly RelicMethod[] = RELIC_METHODS): RelicRow[] {
  const legends = data.relics.filter((r) => r.tier === "legend");
  const rows: RelicRow[] = [];
  for (const method of methods) {
    for (const relic of legends) {
      for (const { low, high } of RELIC_PAIRS) {
        const higher = relicDuelist(data, relic, high, false);
        for (const worn of [true, false]) {
          const holder = relicDuelist(data, relic, low, worn);
          for (const challenger of ["holder", "higher"] as const) {
            const row: RelicRow = { relic: relic.id, method, low, high, worn, challenger, runs, higherWins: 0, holderWins: 0, draws: 0 };
            for (let seed = 1; seed <= runs; seed++) {
              const r = challenger === "holder" ? relicDuel(data, holder, higher, seed, method) : relicDuel(data, higher, holder, seed, method);
              if (r === "draw") row.draws += 1;
              else if ((r === "challenger") === (challenger === "higher")) row.higherWins += 1;
              else row.holderWins += 1;
            }
            rows.push(row);
          }
        }
      }
    }
  }
  return rows;
}

export interface RelicTotal {
  relic: string;
  method: RelicMethod;
  low: number;
  high: number;
  worn: boolean;
  runs: number;
  higherWins: number;
  share: number;
}

/** Both directions of one relic, method, pair and worn / not worn, added together. */
export function relicTotals(rows: readonly RelicRow[]): RelicTotal[] {
  const out = new Map<string, RelicTotal>();
  for (const r of rows) {
    const key = `${r.method}|${r.relic}|${r.low}|${r.worn}`;
    const t = out.get(key) ?? { relic: r.relic, method: r.method, low: r.low, high: r.high, worn: r.worn, runs: 0, higherWins: 0, share: 0 };
    t.runs += r.runs;
    t.higherWins += r.higherWins;
    t.share = t.higherWins / t.runs;
    out.set(key, t);
  }
  return [...out.values()];
}

/** The verdict of one worn total against its baseline: "pass", "fail", or "baseline" (the pair is under the bar without any relic). */
export function relicVerdict(worn: RelicTotal, base: RelicTotal | undefined): "pass" | "fail" | "baseline" {
  if (base !== undefined && base.share < RELIC_BAR) return "baseline";
  return worn.share >= RELIC_BAR ? "pass" : "fail";
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const pts = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}`;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const VERDICT = { pass: "ผ่าน", fail: "ไม่ผ่าน", baseline: "ฐานต่ำกว่าเกณฑ์" } as const;

export function relicMarkdown(data: GameData, rows: readonly RelicRow[], runs: number): string {
  const name = (id: string) => data.relics.find((r) => r.id === id)?.name ?? id;
  const realm = (n: number) => data.realms.find((r) => r.order === n)?.name ?? String(n);
  const totals = relicTotals(rows);
  const out: string[] = [];
  out.push("# รายงานจำลอง: ศาสตราระดับตำนาน กับผู้ที่ขั้นใหญ่สูงกว่าหนึ่งขั้น");
  out.push("");
  out.push("สร้างโดย `npm run sim` (ON-07a) อย่าแก้ไฟล์นี้ด้วยมือ");
  out.push("");
  out.push(`- ทั้งสองฝ่ายเป็นศิษย์ในของสำนักเจ้าของศาสตรา ค่าพื้นฐานทุกด้าน 8 สวมอาวุธ ชุด และตราของสำนัก ใช้วิชาโจมตีและวิชาตั้งรับของสำนัก กับ ${OTHER_SKILLS.join(" และ ")}`);
  out.push("- ฝ่ายล่างอยู่ขั้นสุดท้ายของขั้นใหญ่ ฝ่ายบนอยู่ขั้นแรกของขั้นใหญ่ถัดไป ฝ่ายบนไม่มีศาสตราเสมอ");
  out.push(`- ประลองด้วยกลไกของลานประลอง (beginDuel) ${runs} ศึกต่อทิศ สลับที่นั่งผู้ท้าทั้งสองทิศ รวม ${runs * 2} ศึกต่อคู่ ค่าตั้งต้นตัวสุ่ม 1 ถึง ${runs}`);
  out.push(`- หมดตาแล้วยังไม่จบนับเป็นเสมอ ไม่นับเป็นชัยของฝ่ายใด เกณฑ์: ฝ่ายขั้นสูงกว่าชนะไม่ต่ำกว่า ${pct(RELIC_BAR)} เมื่อรวมสองทิศ วัดด้วยวิธีสมมาตร`);
  out.push('- "ไม่มีศาสตรา" คือคู่เดียวกันที่ฝ่ายล่างไม่สวมศาสตรา "ศาสตราลด" คือจุดร้อยละที่ศาสตราลดอัตราชนะของฝ่ายบน');
  out.push('- คู่ที่ "ไม่มีศาสตรา" ก็ต่ำกว่าเกณฑ์อยู่แล้ว ไม่นับว่าศาสตราไม่ผ่าน (ฐานต่ำกว่าเกณฑ์) เป็นสมดุลของการประลองเอง');
  const table = (method: RelicMethod) => {
    out.push("| ศาสตรา | คู่ | ฝ่ายบนชนะ (รวมสองทิศ) | ไม่มีศาสตรา | ศาสตราลด (จุด) | ผล | ฝ่ายล่างท้า: บนชนะ / ล่างชนะ / เสมอ | ฝ่ายบนท้า: บนชนะ / ล่างชนะ / เสมอ |");
    out.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const t of totals.filter((x) => x.worn && x.method === method)) {
      const base = totals.find((x) => !x.worn && x.method === method && x.relic === t.relic && x.low === t.low);
      const dir = (c: RelicRow["challenger"]) => {
        const r = rows.find((x) => x.worn && x.method === method && x.relic === t.relic && x.low === t.low && x.challenger === c);
        return r ? `${pct(r.higherWins / r.runs)} / ${pct(r.holderWins / r.runs)} / ${pct(r.draws / r.runs)}` : "–";
      };
      const cost = base ? pts(base.share - t.share) : "–";
      out.push(
        `| ${name(t.relic)} | ${realm(t.low)} กับ ${realm(t.high)} | ${pct(t.share)} | ${base ? pct(base.share) : "–"} | ${cost} | ${VERDICT[relicVerdict(t, base)]} | ${dir("holder")} | ${dir("higher")} |`,
      );
    }
    out.push("");
  };
  if (rows.some((r) => r.method === "mirror")) {
    out.push("");
    out.push("## วิธีสมมาตร (เกณฑ์ข้อ 4)");
    out.push("");
    out.push("AI เดียวกันเล่นทั้งสองที่นั่ง: เงาเล่นด้วย AI ของคู่ต่อสู้ตามปกติ ผู้ท้าเล่นด้วยกติกาเดียวกัน คือใช้ท่าเปิดของศาสตราก่อนเมื่อใช้ได้ นอกนั้นสุ่มเท่ากันระหว่างโจมตีธรรมดากับทุกวิชาที่ใช้ได้ วิชาที่ใช้ปราณพัก 2 ตาหลังใช้");
    out.push("");
    table("mirror");
  }
  if (rows.some((r) => r.method === "arena")) {
    out.push("## วิธีลานประลอง (อ้างอิง ไม่ใช่เกณฑ์)");
    out.push("");
    out.push('ผู้ท้าเล่นด้วยวิธี "รู้ทัน" อีกฝ่ายเป็นเงา ที่นั่งผู้ท้าได้เปรียบมาก เป็นงานของ ON-05');
    out.push("");
    table("arena");
  }
  return out.join("\n");
}

export function relicJson(rows: readonly RelicRow[], runs: number): string {
  const all = relicTotals(rows);
  const totals = all.map((t) => {
    const base = all.find((x) => !x.worn && x.method === t.method && x.relic === t.relic && x.low === t.low);
    return { ...t, share: r4(t.share), ...(t.worn ? { cost: base ? r4(base.share - t.share) : null, verdict: relicVerdict(t, base) } : {}) };
  });
  const out = rows.map((r) => ({ ...r, higherShare: r4(r.higherWins / r.runs) }));
  return `${JSON.stringify({ runs, bar: RELIC_BAR, measure: RELIC_MEASURE, seeds: { first: 1, last: runs }, totals, rows: out }, null, 2)}\n`;
}
