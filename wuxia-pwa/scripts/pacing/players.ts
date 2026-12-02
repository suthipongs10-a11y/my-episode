// P4-08: three simulated players through chapter 1, played with the engine's
// own step(), to weigh training a core stat against sitting practice.
//
//   body    picks body at every step inside a stage and never trains, until
//           the next realm is blocked by a stat it lacks; then it trains that
//           stat in every slot until the requirement holds
//   daily   trains one slot a day (the stat the next realm needs, else the
//           cheapest one to raise), picks mind at the steps until mind 8, then body
//   none    never trains; picks mind until mind 8, then body; buys the
//           calm-mind pill when the mind requirement is still short (the only
//           way the game had before P4-08)
//
// Every player lives the same plain day: the elder's job at dawn, then sitting
// practice at home in every slot left, a breakthrough tried whenever the engine
// allows it, the house raised when the coins are there, the foundation pill
// bought when it is on sale. Only the opening story is kept of the events (it
// gives the scroll realm 4 needs); no wayside luck, no fights, so the three
// differ only in what the work order asks about. Breakthroughs roll dice: each
// player is run on the same SEEDS and the table gives the mean and the worst.
import { type Action, canDo, type CoreStats, type GameState, newGame, step, trainingView } from "../../src/engine";
import type { CoreStat, GameData } from "../../src/schema";
import { CORE_STATS } from "../../src/schema";

export type PlayerKind = "body" | "daily" | "none";
export const PLAYER_KINDS: readonly PlayerKind[] = ["body", "daily", "none"];
export const SEEDS = 20;
export const MAX_DAYS = 80;
const MIND_FOR_MAJOR = 8;
/** The opening story's events: the only ones the simulated players meet. */
const STORY_PREFIX = "intro_";

export interface RealmReached {
  realm: number;
  day: number;
  stats: CoreStats;
}

export interface PlayerRun {
  kind: PlayerKind;
  seed: number;
  reached: RealmReached[];
  /** Day the chapter ended (the foundation realm reached), null when it did not within MAX_DAYS. */
  doneDay: number | null;
  /** Training sessions in all, and those spent while a stat requirement blocked the next realm. */
  sessions: number;
  blockedSessions: number;
  pillsBought: number;
}

const total = (s: CoreStats) => CORE_STATS.reduce((a, k) => a + s[k], 0);
export const statTotal = total;

/** The data the players see: the opening story only. */
export function pacingData(data: GameData): GameData {
  return { ...data, events: data.events.filter((e) => e.id.startsWith(STORY_PREFIX)) };
}

/** The stat a realm's requirement still lacks (with equipment), or null. */
function blockingStat(s: GameState, data: GameData): CoreStat | null {
  const next = data.realms.find((r) => r.order === s.realm + 1);
  const need = next?.requires.statMin;
  if (!next || !need || s.cultivatedQi < next.qiRequired) return null;
  for (const k of CORE_STATS) if ((need[k] ?? 0) > s.stats[k]) return k;
  return null;
}

/** The stat a daily trainer works on: what the next major realm needs, else the cheapest to raise. */
function dailyStat(s: GameState, data: GameData): CoreStat | null {
  const major = data.realms.find((r) => r.order > s.realm && r.major);
  for (const k of CORE_STATS) if ((major?.requires.statMin?.[k] ?? 0) > s.stats[k]) return k;
  const view = trainingView(s, data);
  const open = view.stats.filter((x) => x.verdict.ok && x.sessions !== null);
  const order: CoreStat[] = ["mind", "body", "qi", "wit", "luck"];
  open.sort((a, b) => (a.sessions ?? 0) - (b.sessions ?? 0) || order.indexOf(a.stat) - order.indexOf(b.stat));
  return open[0]?.stat ?? null;
}

export function playOne(full: GameData, kind: PlayerKind, seed: number): PlayerRun {
  const data = pacingData(full);
  let s: GameState = newGame(data, { seed: seed * 7919, protagonist: seed % 2 ? "p_male" : "p_female" });
  const run: PlayerRun = { kind, seed, reached: [], doneDay: null, sessions: 0, blockedSessions: 0, pillsBought: 0 };

  const act = (a: Action): boolean => {
    if (!canDo(s, data, a).ok) return false;
    const r = step(s, data, a);
    if (!r.ok) return false;
    const before = s.realm;
    s = r.state;
    if (s.realm > before) run.reached.push({ realm: s.realm, day: s.day, stats: { ...s.stats } });
    settle();
    return true;
  };
  /** The opening story: always the first choice that can be taken. */
  const settle = (): void => {
    for (let guard = 0; guard < 20 && s.pendingEvent !== null; guard++) {
      const id = s.pendingEvent.id;
      const ev = data.events.find((e) => e.id === id);
      const open = (ev?.choices ?? []).map((_, choice): Action => ({ type: "choose", event: id, choice })).find((a) => canDo(s, data, a).ok);
      if (!open || !act(open)) return;
    }
  };
  const go = (to: string): void => {
    if (s.location !== to) act({ type: "travel", to });
  };
  const pick = (): CoreStat => (kind === "body" ? "body" : s.stats.mind < MIND_FOR_MAJOR ? "mind" : "body");
  const tryBreakthrough = (): boolean => act({ type: "breakthrough", pill: null, stat: pick() });

  for (let guard = 0; s.day <= MAX_DAYS && guard < MAX_DAYS * 40; guard++) {
    const day = s.day;
    // Dawn: the elder's job, then the shops when there is something worth buying.
    go("village_square");
    act({ type: "work" });
    const foundationNeeded = s.realm >= 6 && !Object.keys(s.bag).some((id) => id.startsWith("pill_foundation"));
    if (foundationNeeded && canDo({ ...s, location: "apothecary" }, data, { type: "buy", item: "pill_foundation", qty: 1 }).ok) {
      go("apothecary");
      act({ type: "buy", item: "pill_foundation", qty: 1 });
    }
    if (kind === "none" && blockingStat(s, data) === "mind" && canDo({ ...s, location: "apothecary" }, data, { type: "buy", item: "pill_mind", qty: 1 }).ok) {
      go("apothecary");
      if (act({ type: "buy", item: "pill_mind", qty: 1 })) {
        run.pillsBought += 1;
        act({ type: "use_item", item: "pill_mind" });
      }
    }
    go("home");
    // The house is raised once the coins are there, but never with the foundation pill still to pay for.
    const reserve = s.realm >= 5 && foundationNeeded ? 500 : 0;
    const nextHome = data.locations.find((l) => l.id === "home")?.levels?.find((l) => l.level === s.homeLevel + 1);
    if (nextHome && s.coins - reserve >= nextHome.price) act({ type: "upgrade_home" });

    let trainedToday = false;
    while (s.day === day && s.slot < 6) {
      if (tryBreakthrough()) continue;
      const blocked = blockingStat(s, data);
      if (blocked !== null && kind !== "none") {
        if (act({ type: "train_stat", stat: blocked })) {
          run.sessions += 1;
          run.blockedSessions += 1;
          continue;
        }
      }
      if (kind === "daily" && !trainedToday) {
        const stat = dailyStat(s, data);
        trainedToday = true;
        if (stat !== null && act({ type: "train_stat", stat })) {
          run.sessions += 1;
          continue;
        }
      }
      if (!act({ type: "meditate" })) break;
    }
    if (run.doneDay === null && s.realm >= 7) run.doneDay = run.reached.find((r) => r.realm === 7)?.day ?? s.day;
    if (run.doneDay !== null) break;
    act({ type: "sleep" });
    if (s.day === day) break;
  }
  return run;
}

export function playAll(data: GameData): Record<PlayerKind, PlayerRun[]> {
  const out = {} as Record<PlayerKind, PlayerRun[]>;
  for (const kind of PLAYER_KINDS) out[kind] = Array.from({ length: SEEDS }, (_, i) => playOne(data, kind, i + 1));
  return out;
}

const mean = (xs: number[]) => (xs.length === 0 ? NaN : xs.reduce((a, b) => a + b, 0) / xs.length);
const KIND_NAME: Record<PlayerKind, string> = {
  body: "เลือกกายทุกครั้ง ฝึกเมื่อถูกกั้น",
  daily: "ฝึกค่าพลังวันละ 1 ยาม",
  none: "ไม่ฝึกเลย (ซื้อยาสงบจิต)",
};

/** The three players as Markdown: the day each realm was reached and the stats then, mean over SEEDS. */
export function playersMarkdown(data: GameData): string {
  const runs = playAll(data);
  const realms = [...data.realms].sort((a, b) => a.order - b.order).slice(1);
  const out: string[] = [];
  out.push("## ผู้เล่นจำลองสามแบบ (P4-08)");
  out.push("");
  out.push(`ทุกแบบรับงานผู้เฒ่าตอนรุ่งสาง นั่งฝึกทุกยามที่เหลือ ทะลวงขั้นทันทีที่ทำได้ อัปเกรดเรือนเมื่อเงินพอ ซื้อยาสร้างฐานเมื่อมีขาย เจอเฉพาะเหตุการณ์เปิดเรื่อง ค่าเฉลี่ยของ ${SEEDS} ค่าเริ่มต้น (วงเล็บ: ช้าสุด)`);
  out.push("");
  out.push(`| ขั้น | ${PLAYER_KINDS.map((k) => `วันที่ถึง: ${KIND_NAME[k]}`).join(" | ")} | ${PLAYER_KINDS.map((k) => `ค่าพลังรวม: ${KIND_NAME[k]}`).join(" | ")} |`);
  out.push(`| --- | ${PLAYER_KINDS.map(() => "---").join(" | ")} | ${PLAYER_KINDS.map(() => "---").join(" | ")} |`);
  for (const r of realms) {
    const days = PLAYER_KINDS.map((k) => {
      const ds = runs[k].map((x) => x.reached.find((y) => y.realm === r.order)?.day).filter((d): d is number => d !== undefined);
      return ds.length === SEEDS ? `${mean(ds).toFixed(1)} (${Math.max(...ds)})` : `${ds.length}/${SEEDS} ถึง`;
    });
    const stats = PLAYER_KINDS.map((k) => {
      const rs = runs[k].map((x) => x.reached.find((y) => y.realm === r.order)).filter((y): y is RealmReached => y !== undefined);
      if (rs.length === 0) return "-";
      const avg = (f: (s: CoreStats) => number) => mean(rs.map((y) => f(y.stats))).toFixed(1);
      return `${avg(total)} (กาย ${avg((s) => s.body)} จิต ${avg((s) => s.mind)})`;
    });
    out.push(`| ${r.order} ${r.name} | ${days.join(" | ")} | ${stats.join(" | ")} |`);
  }
  out.push("");
  for (const k of PLAYER_KINDS) {
    const rs = runs[k];
    const done = rs.map((x) => x.doneDay).filter((d): d is number => d !== null);
    out.push(
      `- ${KIND_NAME[k]}: จบบท ${done.length}/${SEEDS} ช้าสุดวันที่ ${done.length ? Math.max(...done) : "-"} · ฝึกรวมเฉลี่ย ${mean(rs.map((x) => x.sessions)).toFixed(1)} ครั้ง · ฝึกตอนถูกกั้นมากสุด ${Math.max(...rs.map((x) => x.blockedSessions))} ครั้ง · ซื้อยาสงบจิตเฉลี่ย ${mean(rs.map((x) => x.pillsBought)).toFixed(1)} เม็ด`,
    );
  }
  out.push("");
  return out.join("\n");
}

/** The numbers the work order's criterion 5 is judged by. */
export function pacingVerdict(data: GameData) {
  const runs = playAll(data);
  const foundationDay = (k: PlayerKind) => mean(runs[k].map((x) => x.doneDay ?? Infinity));
  const foundationStats = (k: PlayerKind) => mean(runs[k].map((x) => statTotal(x.reached.find((y) => y.realm === 7)?.stats ?? { body: 0, qi: 0, mind: 0, wit: 0, luck: 0 })));
  return {
    runs,
    dailyLate: foundationDay("daily") - foundationDay("none"),
    dailyStatsMore: foundationStats("daily") - foundationStats("none"),
    bodyBlockedMax: Math.max(...runs.body.map((x) => x.blockedSessions)),
    latestDone: Math.max(...PLAYER_KINDS.flatMap((k) => runs[k].map((x) => x.doneDay ?? Infinity))),
    meanDone: Object.fromEntries(PLAYER_KINDS.map((k) => [k, foundationDay(k)])) as Record<PlayerKind, number>,
    meanStats: Object.fromEntries(PLAYER_KINDS.map((k) => [k, foundationStats(k)])) as Record<PlayerKind, number>,
  };
}
