// The sect line (สำนัก): sit the entrance exam as soon as the qi is there, do the
// duty every day, hand in beast cores, sit in the training room, trade points
// for skills and pills, and enter the new disciples' tournament once at the
// second stage of qi gathering with qi pills in hand. The elder's job and
// whatever drops are not owed to the sect pay for the rest.
import { type Action, nextRealmOf, sectOf } from "../../src/engine";
import { breakthroughAction, type Candidate, dawnNews, type ErrandPhase, buyRound, feedPet, gearWishes, growthCandidates, huntCandidates, meditateCandidate, seekCandidates, sellSurplus, tidy, useThings, workCandidate, type LineKit } from "./common";
import { chanceOf, chanceParts } from "../../src/engine";
import type { Agent } from "./agent";

const SECT_PLACE = "sect_yard";
const CORES = ["mat_beast_core_low", "mat_beast_core_mid"];
/** Qi pills the entrant carries to the tournament. */
const TOURNAMENT_PILLS = 4;
/** Realm from which the entrant sits the tournament. */
const TOURNAMENT_REALM = 5;

const isDisciple = (a: Agent): boolean => a.s.sect.rank !== "none";

function tournamentPending(a: Agent): boolean {
  return isDisciple(a) && a.s.sect.result === "none" && a.s.realm >= 4;
}

/** Points that training leaves alone: the qi pills of the tournament and the skill the sect teaches. */
function holdBack(a: Agent): number {
  let hold = 0;
  if (tournamentPending(a)) hold += 8 * Math.max(0, TOURNAMENT_PILLS - a.count("pill_qi"));
  if (isDisciple(a) && !a.s.skills.includes("s_rock_fall")) hold += 40;
  return hold;
}

/** Exchange wishes in order, each only while the points are there; `surplus` ones wait for points beyond the training's. */
function exchangeWishes(a: Agent): { offer: string; cost: number; surplus: boolean }[] {
  const out: { offer: string; cost: number; surplus: boolean }[] = [];
  if (tournamentPending(a) && a.count("pill_qi") < TOURNAMENT_PILLS) out.push({ offer: "pill_qi", cost: 8, surplus: false });
  if (!a.s.skills.includes("s_rock_fall")) out.push({ offer: "s_rock_fall", cost: 40, surplus: false });
  if (a.count("a_sect_robe") === 0) out.push({ offer: "a_sect_robe", cost: 60, surplus: true });
  if (!a.s.skills.includes("s_stone_skin") && a.s.realm >= 5) out.push({ offer: "s_stone_skin", cost: 40, surplus: true });
  if (a.s.sect.rank === "inner" && a.count("w_sect_sword") === 0) out.push({ offer: "w_sect_sword", cost: 80, surplus: true });
  if (a.count("pill_heal") < 2) out.push({ offer: "pill_heal", cost: 8, surplus: true });
  return out;
}

/** The sect's free actions: hand in cores, take the promotion, spend points. Travels only when one of them is on. */
function sectErrands(a: Agent): void {
  if (!isDisciple(a)) return;
  const cores = CORES.filter((id) => a.count(id) > 0);
  const promote = a.canAt(SECT_PLACE, { type: "sect_promote" });
  const wish = exchangeWishes(a).find((w) => a.s.contribution >= w.cost + (w.surplus ? 5 : 0) && a.canAt(SECT_PLACE, { type: "sect_exchange", offer: w.offer }));
  if (cores.length === 0 && !promote && !wish) return;
  a.go(SECT_PLACE);
  for (const id of cores) a.tryAct({ type: "sect_offer", item: id, qty: a.count(id) });
  a.tryAct({ type: "sect_promote" });
  for (let guard = 0; guard < 10; guard++) {
    const w = exchangeWishes(a).find((x) => a.s.contribution >= x.cost + (x.surplus ? 5 : 0) && a.canAt(SECT_PLACE, { type: "sect_exchange", offer: x.offer }));
    if (!w || !a.act({ type: "sect_exchange", offer: w.offer })) break;
    if (w.offer.startsWith("w_") || w.offer.startsWith("a_")) tidy(a);
  }
}

/** Plays the tournament: the first round, then qi pills and the next round until it is over. */
function playTournament(a: Agent): boolean {
  if (!a.go(SECT_PLACE) || !a.act({ type: "tournament_enter" })) return false;
  a.settle();
  for (let guard = 0; guard < 8 && a.s.sect.tournament !== null && !a.s.sect.tournament.fighting && a.stuck === null; guard++) {
    // Casting qi does not come back between rounds; the pills the entrant carries do.
    for (let n = 0; n < 8 && a.count("pill_qi") > 0; n++) {
      const before = a.s.castingQi;
      if (!a.tryAct({ type: "use_item", item: "pill_qi" }) || a.s.castingQi === before) break;
    }
    if (a.s.hp < 0.5 * a.maxes().maxHp) a.tryAct({ type: "use_item", item: "pill_heal" });
    if (!a.act({ type: "tournament_next" })) return true;
    a.settle();
  }
  return true;
}

/** At the yard anyway: hand in what is owed and spend the points. Always true (the slot's action is done). */
function inYard(a: Agent): boolean {
  sectErrands(a);
  return true;
}

function keepSect(a: Agent): (id: string) => number {
  return (id) => (CORES.includes(id) && a.s.realm >= 3 ? 20 : 0);
}

export const sectLine: LineKit = {
  errands(a: Agent, phase: ErrandPhase): void {
    useThings(a);
    tidy(a);
    if (phase === "dawn") {
      dawnNews(a);
      return;
    }
    feedPet(a);
    sectErrands(a);
    sellSurplus(a, keepSect(a));
    buyRound(a, 0.5, (x) => gearWishes(x));
  },

  candidates(a: Agent): Candidate[] {
    const out: Candidate[] = [...growthCandidates(a, a.s.sect.exam === null && !isDisciple(a) ? "wit" : "body")];

    // The training room's breakthrough, when the attempt is next and the points are there.
    const base = breakthroughAction(a, "body");
    const next = nextRealmOf(a.s, a.data);
    if (base && base.type === "breakthrough" && next && isDisciple(a)) {
      const act: Action = { type: "sect_breakthrough", pill: base.pill, stat: base.stat, foundation: base.foundation ?? null };
      const plain = chanceOf(chanceParts(a.s, a.data, next, base.pill));
      if (plain < 90 && a.canAt(SECT_PLACE, act)) out.push({ label: "ทะลวงขั้นในห้องฝึก", value: 1001, run: () => a.go(SECT_PLACE) && a.tryAct(act) });
    }

    if (!isDisciple(a) && a.s.realm >= 3 && a.s.cultivatedQi >= 350 && a.s.hp >= 0.9 * a.maxes().maxHp && a.slotsLeft >= 2 && a.canAt(SECT_PLACE, { type: "sect_exam" })) {
      out.push({ label: "สอบเข้าสำนัก", value: 800, run: () => a.go(SECT_PLACE) && a.tryAct({ type: "sect_exam" }) });
    }
    if (
      isDisciple(a) &&
      a.s.realm >= TOURNAMENT_REALM &&
      a.s.sect.result === "none" &&
      (a.count("pill_qi") >= 3 || a.s.realm >= 6) &&
      a.s.hp >= 0.95 * a.maxes().maxHp &&
      a.canAt(SECT_PLACE, { type: "tournament_enter" })
    ) {
      out.push({ label: "ลงประลอง", value: 900, run: () => playTournament(a) });
    }
    if (isDisciple(a)) {
      if (a.canAt(SECT_PLACE, { type: "sect_duty" })) out.push({ label: "ทำเวร", value: 54, run: () => a.go(SECT_PLACE) && a.tryAct({ type: "sect_duty" }) && inYard(a) });
      const train = sectOf(a.data)?.sect.training ?? { cost: 5, qi: 50 };
      if (a.s.contribution - train.cost >= holdBack(a) && a.canAt(SECT_PLACE, { type: "sect_train" })) {
        out.push({ label: "ฝึกในห้องฝึก", value: train.qi * a.rates.qi, run: () => a.go(SECT_PLACE) && a.tryAct({ type: "sect_train" }) && inYard(a) });
      }
    }
    out.push(...huntCandidates(a, 1.0), ...seekCandidates(a, 0.6), ...workCandidate(a), ...meditateCandidate(a));
    return out;
  },
};
