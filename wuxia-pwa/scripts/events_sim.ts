// P3-06: plays N starting values (seeds) for D days through the engine's public
// API with one plain player policy and prints how often each event happened, and
// where coins and qi came from. A measuring tool for adding events, not a
// balance tool. Deterministic: the same seeds give the same table.
//   npm run events-sim                  30 seeds, 90 days, Markdown table
//   npm run events-sim -- 10 60         10 seeds, 60 days
import {
  type Action,
  canDo,
  createRng,
  eventView,
  type GameState,
  newGame,
  runFight,
  step,
  type StepEvent,
} from "../src/engine";
import type { GameData } from "../src/schema";
import { buildGameData, readDataFiles } from "./sim/data";

const SEEDS = Number(process.argv[2] ?? 30);
const DAYS = Number(process.argv[3] ?? 90);
/** The tuning limit of P3-06: more than this many times in the span is a nuisance. */
const TOO_OFTEN = 5;

type Source = "work" | "practice" | "event" | "fight" | "other";

interface Totals {
  coinsGain: Record<Source, number>;
  coinsNet: Record<Source, number>;
  qiGain: Record<Source, number>;
  qiNet: Record<Source, number>;
  consolation: number;
}

const blank = (): Record<Source, number> => ({ work: 0, practice: 0, event: 0, fight: 0, other: 0 });

/** What one player-day looks like: where to stand and what to do there, by day. */
type Stop = { at: string; todo: "work" | "practice" | "talk" | "rumors" | "hunt" | "explore" | "challenge" | "visit" };
// Four routines in turn, one a day. Each stop is one slot at most (visiting is
// free: it only puts the player on arrival at a place). Breakthroughs are tried
// whenever the player practises at home, as a player would.
const ROUTINES: Stop[][] = [
  [
    { at: "home", todo: "practice" },
    { at: "village_square", todo: "work" },
    { at: "village_square", todo: "talk" },
    { at: "forest", todo: "hunt" },
    { at: "forest", todo: "hunt" },
    { at: "home", todo: "practice" },
  ],
  [
    { at: "home", todo: "practice" },
    { at: "market", todo: "visit" },
    { at: "apothecary", todo: "visit" },
    { at: "sect_yard", todo: "visit" },
    { at: "village_square", todo: "work" },
    { at: "forest", todo: "explore" },
    { at: "forest", todo: "hunt" },
  ],
  [
    { at: "forest", todo: "explore" },
    { at: "forest", todo: "challenge" },
    { at: "forest", todo: "hunt" },
    { at: "village_square", todo: "work" },
    { at: "market", todo: "visit" },
    { at: "home", todo: "practice" },
  ],
  [
    { at: "home", todo: "practice" },
    { at: "village_square", todo: "work" },
    { at: "inn", todo: "rumors" },
    { at: "sect_yard", todo: "visit" },
    { at: "apothecary", todo: "visit" },
    { at: "market", todo: "visit" },
    { at: "home", todo: "practice" },
  ],
];

function sourceOf(action: Action): Source {
  switch (action.type) {
    case "work":
      return "work";
    case "meditate":
      return "practice";
    case "choose":
      return "event";
    case "hunt":
    case "fight":
      return "fight";
    default:
      return "other";
  }
}

interface Run {
  counts: Map<string, number>;
  /** "event#choice" of a conditional choice -> times it was on offer. */
  specials: Map<string, number>;

  totals: Totals;
  realm: number;
  coins: number;
}

function play(data: GameData, seed: number): Run {
  const rng = createRng(1000 + seed);
  let s: GameState = newGame(data, { seed: seed * 7919, protagonist: seed % 2 ? "p_male" : "p_female" });
  const counts = new Map<string, number>();
  const specials = new Map<string, number>();
  const totals: Totals = { coinsGain: blank(), coinsNet: blank(), qiGain: blank(), qiNet: blank(), consolation: 0 };

  const account = (src: Source, events: readonly StepEvent[]): void => {
    for (const e of events) {
      if (e.type === "event_started") counts.set(e.event, (counts.get(e.event) ?? 0) + 1);
      if (e.type === "coins") {
        totals.coinsNet[src] += e.delta;
        if (e.delta > 0) totals.coinsGain[src] += e.delta;
      }
      if (e.type === "cultivated_qi") {
        totals.qiNet[src] += e.delta;
        if (e.delta > 0) totals.qiGain[src] += e.delta;
      }
      if (e.type === "event_none") totals.consolation += 5;
    }
  };
  const act = (a: Action): boolean => {
    if (!canDo(s, data, a).ok) return false;
    const r = step(s, data, a);
    if (!r.ok) return false;
    s = r.state;
    account(sourceOf(a), r.events);
    return true;
  };
  /** Answers whatever waits: a fight is fought out, an event gets a random choice that can be paid. */
  const settle = (): void => {
    for (let guard = 0; guard < 40 && (s.fight !== null || s.pendingEvent !== null); guard++) {
      if (s.fight !== null) {
        const done = runFight(s, data);
        s = done.state;
        account("fight", done.events);
        continue;
      }
      const ev = data.events.find((e) => e.id === s.pendingEvent?.id);
      const id = s.pendingEvent?.id ?? "";
      for (const c of eventView(s, data)?.choices ?? []) {
        if (c.special) specials.set(`${id}#${c.index}`, (specials.get(`${id}#${c.index}`) ?? 0) + 1);
      }
      const open = (ev?.choices ?? []).map((_, choice): Action => ({ type: "choose", event: id, choice })).filter((a) => canDo(s, data, a).ok);
      if (open.length === 0) return;
      act(open[rng.int(0, open.length - 1)] as Action);
    }
  };
  const go = (to: string): void => {
    if (s.location !== to) {
      act({ type: "travel", to });
      settle();
    }
  };
  const mindFirst = (): "mind" | "body" => (s.stats.mind < 8 ? "mind" : "body");

  for (let guard = 0; s.day <= DAYS && guard < 4000; guard++) {
    const day = s.day;
    const routine = ROUTINES[rng.int(0, ROUTINES.length - 1)] as Stop[];
    // A player does not start every day the same way: 0 to 2 slots of practice first.
    go("home");
    for (let pad = rng.int(0, 2); pad > 0 && s.day === day; pad--) {
      if (act({ type: "breakthrough", pill: null, stat: mindFirst() }) || act({ type: "meditate" })) settle();
    }
    for (const stop of routine) {
      if (s.day !== day) break;
      go(stop.at);
      if (s.location !== stop.at) continue;
      switch (stop.todo) {
        case "practice":
          if (!act({ type: "breakthrough", pill: null, stat: mindFirst() })) act({ type: "meditate" });
          break;
        case "work":
          act({ type: "work" });
          break;
        case "talk":
          act({ type: "talk" });
          break;
        case "rumors":
          act({ type: "rumors" });
          break;
        case "hunt": {
          let done = false;
          for (const depth of [3, 2, 1]) if (!done) done = act({ type: "hunt", depth });
          break;
        }
        case "explore": {
          let done = false;
          for (const depth of [3, 2, 1]) if (!done) done = act({ type: "explore", depth });
          break;
        }
        case "challenge": {
          for (const m of data.monsters) if (m.tier === "elite" && canDo(s, data, { type: "challenge", monster: m.id }).ok) {
            act({ type: "challenge", monster: m.id });
            break;
          }
          break;
        }
        case "visit":
          break;
      }
      settle();
    }
    if (s.day !== day) continue;
    // Whatever slots are left go to practice at home, then the day ends in bed.
    go("home");
    while (s.day === day && (act({ type: "breakthrough", pill: null, stat: mindFirst() }) || act({ type: "meditate" }))) settle();
    go("home");
    if (s.day === day) act({ type: "sleep" });
    if (s.day === day) break;
  }
  return { counts, specials, totals, realm: s.realm, coins: s.coins };
}

function whenText(data: GameData, id: string): string {
  const w = data.events.find((e) => e.id === id)?.when;
  if (!w) return "";
  const bits: string[] = [w.location + (w.depth ? `/${w.depth}` : ""), w.slots.join("+")];
  if (w.realmMin !== undefined || w.realmMax !== undefined) bits.push(`realm ${w.realmMin ?? 1}-${w.realmMax ?? "*"}`);
  if (w.dayMin !== undefined) bits.push(`day>=${w.dayMin}`);
  for (const f of w.flags ?? []) bits.push(`+${f}`);
  if (w.hasItem !== undefined) bits.push(`has ${w.hasItem}`);
  return bits.join(" ");
}

function main(): void {
  const data = buildGameData(readDataFiles());
  const runs = Array.from({ length: SEEDS }, (_, i) => play(data, i + 1));
  const sum = (f: (r: Run) => number): number => runs.reduce((a, r) => a + f(r), 0) / runs.length;

  console.log(`# Events over ${DAYS} days, ${SEEDS} starting values\n`);
  console.log("| event | mean times | seeds with 1+ | most in one run | when |");
  console.log("| --- | ---: | ---: | ---: | --- |");
  const flagged: string[] = [];
  const never: string[] = [];
  for (const e of data.events) {
    const per = runs.map((r) => r.counts.get(e.id) ?? 0);
    const mean = per.reduce((a, b) => a + b, 0) / per.length;
    const any = per.filter((n) => n > 0).length;
    const mx = Math.max(...per);
    if (mean > TOO_OFTEN) flagged.push(e.id);
    if (any === 0) never.push(e.id);
    console.log(`| \`${e.id}\` | ${mean.toFixed(2)} | ${any} | ${mx} | ${whenText(data, e.id)} |`);
  }
  console.log(`\nNever happened: ${never.length === 0 ? "none" : never.join(", ")}`);
  console.log(`Mean above ${TOO_OFTEN}: ${flagged.length === 0 ? "none" : flagged.join(", ")}`);

  console.log("\n| conditional choice | times on offer, all runs | runs that saw it |");
  console.log("| --- | ---: | ---: |");
  for (const e of data.events) {
    e.choices.forEach((c, i) => {
      if (c.requires === undefined) return;
      const per = runs.map((r) => r.specials.get(`${e.id}#${i}`) ?? 0);
      console.log(`| \`${e.id}\` choice ${i + 1} | ${per.reduce((a, b) => a + b, 0)} | ${per.filter((n) => n > 0).length} |`);
    });
  }

  const perDay = (n: number): string => (n / DAYS).toFixed(1);
  console.log("\n| per day, mean | coins gained | coins net | qi gained | qi net |");
  console.log("| --- | ---: | ---: | ---: | ---: |");
  for (const src of ["work", "practice", "event", "fight"] as Source[]) {
    console.log(
      `| ${src} | ${perDay(sum((r) => r.totals.coinsGain[src]))} | ${perDay(sum((r) => r.totals.coinsNet[src]))} | ${perDay(sum((r) => r.totals.qiGain[src]))} | ${perDay(sum((r) => r.totals.qiNet[src]))} |`,
    );
  }
  const coinsAll = sum((r) => Object.values(r.totals.coinsGain).reduce((a, b) => a + b, 0));
  const qiAll = sum((r) => Object.values(r.totals.qiGain).reduce((a, b) => a + b, 0));
  console.log(`\nEvents' share of all coins gained: ${((sum((r) => r.totals.coinsGain.event) / coinsAll) * 100).toFixed(0)}%`);
  console.log(`Events' share of all qi gained: ${((sum((r) => r.totals.qiGain.event) / qiAll) * 100).toFixed(0)}% (qi from looking for an event and finding none: ${perDay(sum((r) => r.totals.consolation))} a day)`);
  const realms = runs.map((r) => r.realm);
  console.log(`Realm reached on the last day: min ${Math.min(...realms)}, mean ${(realms.reduce((a, b) => a + b, 0) / realms.length).toFixed(1)}, max ${Math.max(...realms)}`);
}

main();
