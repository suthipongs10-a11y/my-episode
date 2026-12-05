// Turns what the engine reported for one choice into what the event screen
// tells, in order: the check, the outcome text, the list of changes, and what
// comes next. Pure; no game rule. A change is only listed when the engine said
// it happened, and the flag lines only when the flag really changed.
import type { gameData } from "../../data";
import type { CostPart, StepEvent } from "../../engine";
import { placeNameOf } from "../world/places";
import type { EventStep } from "../store/gameStore";
import { bondLevelName, skillLearnedLine, slotOfLearned, CHECK_STAT_NAME, CORE_STAT_NAME, EVENT_UI as T, itemNameOf, monsterNameOf } from "../text/thai";

export type Tone = "gain" | "loss" | "note";

export interface LedgerLine {
  key: string;
  /** What kind of change; the screen's checks read it. */
  kind: string;
  tone: Tone;
  /** Art path under public/assets, null for none. */
  icon: string | null;
  label: string;
  /** "+15", "-1", "2 วัน"; null for a line without a number. */
  amount: string | null;
  /** The raw change for tests: delta, or the id it is about. */
  data: string;
  /** A character's face rather than an icon. */
  face?: boolean;
}

export interface Tale {
  check: { stat: string; chance: number; success: boolean; value: number } | null;
  outcome: string | null;
  lines: LedgerLine[];
  /** The first opponent of a fight that follows; null for none. */
  fightFoe: string | null;
  /** Another event follows at once. */
  nextEvent: boolean;
  /** P4-04: the companion beast that joined the player in this outcome; null for none. */
  petJoined: string | null;
}

export const HP_ICON = "icon/res_hp.webp";
export const TIME_ICON = "icon/res_time.webp";
const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const tone = (n: number): Tone => (n >= 0 ? "gain" : "loss");

export function costLine(p: CostPart, data: typeof gameData): { icon: string; label: string } {
  switch (p.kind) {
    case "coins":
      return { icon: "icon/it_coin_pouch.webp", label: "อีแปะ" };
    case "qi":
      return { icon: "icon/stat_qi.webp", label: T.qiGathered };
    case "qiCost":
      return { icon: "icon/stat_qi.webp", label: T.qiCost };
    case "item":
      return { icon: data.items.find((i) => i.id === p.item)?.art ?? "", label: itemNameOf(data, p.item) };
    // P3-08. No picture of blood or an hourglass exists yet: the bandage and the burning candle stand in for them.
    case "hp":
      return { icon: HP_ICON, label: T.hp };
    case "time":
      return { icon: TIME_ICON, label: T.time };
  }
}

export function buildTale(step: EventStep, data: typeof gameData): Tale {
  const tale: Tale = { check: null, outcome: null, lines: [], fightFoe: null, nextEvent: false, petJoined: null };
  // P3-08: hidden choices are left out of the view, so find the choice by its index, not its position.
  const choice = step.view.choices.find((c) => c.index === step.choice);
  let ended = false;
  const flagsBefore = new Set(step.before.flags);
  let flagSet = false;
  let flagCleared = false;
  let n = 0;
  // P4-08: a beast's bond is told as a change, except when feeding or joining already said it
  // (the pet_fed sentence carries its gain; a beast that just joined starts at its first level).
  const saidBy = new Set<string>();
  const add = (l: Omit<LedgerLine, "key">) => tale.lines.push({ ...l, key: `${n++}-${l.kind}` });
  for (const e of step.events as StepEvent[]) {
    if (ended) {
      if (e.type === "event_started") tale.nextEvent = true;
      if (e.type === "fight_started" && tale.fightFoe === null) tale.fightFoe = monsterNameOf(data, e.foe);
      continue;
    }
    switch (e.type) {
      case "event_check":
        tale.check = { stat: CHECK_STAT_NAME[e.stat], chance: e.chance, success: e.success, value: choice?.check?.value ?? 0 };
        break;
      case "event_outcome":
        tale.outcome = e.text;
        break;
      case "event_ended":
        ended = true;
        break;
      case "coins":
        if (e.delta !== 0) add({ kind: "coins", tone: tone(e.delta), icon: "icon/it_coin_pouch.webp", label: "อีแปะ", amount: sign(e.delta), data: String(e.delta) });
        break;
      case "cultivated_qi":
        if (e.delta !== 0) add({ kind: "qi", tone: tone(e.delta), icon: "icon/stat_qi.webp", label: T.qiGathered, amount: sign(e.delta), data: String(e.delta) });
        break;
      case "casting_qi":
        if (e.delta !== 0) add({ kind: "casting_qi", tone: tone(e.delta), icon: "icon/stat_qi.webp", label: T.qiCost, amount: sign(e.delta), data: String(e.delta) });
        break;
      case "item":
        add({ kind: `item:${e.item}`, tone: tone(e.delta), icon: data.items.find((i) => i.id === e.item)?.art ?? null, label: itemNameOf(data, e.item), amount: sign(e.delta), data: String(e.delta) });
        break;
      case "loot_lost":
        add({ kind: `lost:${e.item}`, tone: "loss", icon: data.items.find((i) => i.id === e.item)?.art ?? null, label: T.lootLost(itemNameOf(data, e.item)), amount: null, data: String(e.qty) });
        break;
      case "stat":
        if (e.delta !== 0) add({ kind: `stat:${e.stat}`, tone: tone(e.delta), icon: `icon/stat_${e.stat}.webp`, label: CORE_STAT_NAME[e.stat], amount: sign(e.delta), data: String(e.delta) });
        break;
      case "hp":
        add({ kind: "hp", tone: tone(e.delta), icon: HP_ICON, label: T.hp, amount: sign(e.delta), data: String(e.delta) });
        break;
      case "time_spent":
        add({ kind: "time", tone: "loss", icon: TIME_ICON, label: T.time, amount: T.slots(e.slots), data: String(e.slots) });
        break;
      case "virtue":
        if (e.delta !== 0) add({ kind: "virtue", tone: tone(e.delta), icon: "icon/res_virtue.webp", label: "คุณธรรม", amount: sign(e.delta), data: String(e.delta) });
        break;
      case "fame":
        if (e.delta !== 0) add({ kind: "fame", tone: tone(e.delta), icon: "icon/res_fame.webp", label: "ชื่อเสียง", amount: sign(e.delta), data: String(e.delta) });
        break;
      case "relation": {
        if (e.delta === 0) break;
        const npc = data.npcs.find((x) => x.id === e.npc);
        const name = npc?.name ?? "ผู้หนึ่ง";
        add({
          kind: `relation:${e.npc}`,
          tone: tone(e.delta),
          icon: npc?.art ?? null,
          face: true,
          label: e.delta > 0 ? T.relationUp(name) : T.relationDown(name),
          amount: null,
          data: String(e.delta),
        });
        break;
      }
      case "knowledge": {
        const m = data.monsters.find((x) => x.id === e.monster);
        add({ kind: `knowledge:${e.monster}`, tone: "gain", icon: m?.art ?? null, face: true, label: T.knowledge(monsterNameOf(data, e.monster)), amount: null, data: String(e.level) });
        break;
      }
      case "skill_learned": {
        const sk = data.skills.find((x) => x.id === e.skill);
        add({ kind: `skill:${e.skill}`, tone: "gain", icon: `icon/${e.skill}.webp`, label: skillLearnedLine(sk?.name ?? "วิชานั้น", slotOfLearned(step.events as StepEvent[], e.skill)), amount: null, data: e.skill });
        break;
      }
      case "unlocked": {
        const label =
          e.kind === "recipe"
            ? T.recipe(itemNameOf(data, e.id))
            : e.kind === "location"
              ? T.location(placeNameOf(e.id, data) || "ที่แห่งหนึ่ง")
              : T.pet(data.pets.find((p) => p.id === e.id)?.name ?? "สัตว์ตัวหนึ่ง");
        add({ kind: `unlock:${e.kind}`, tone: "gain", icon: null, label, amount: null, data: e.id });
        break;
      }
      case "pet_joined":
        tale.petJoined = e.pet;
        saidBy.add(e.pet);
        break;
      case "pet_fed":
        saidBy.add(e.pet);
        break;
      case "pet_bond": {
        if (e.delta === 0 || e.source === "feed" || saidBy.has(e.pet)) break;
        const pet = data.pets.find((p) => p.id === e.pet);
        add({ kind: `pet_bond:${e.pet}`, tone: tone(e.delta), icon: pet?.art[0] ?? null, face: true, label: T.bond(pet?.name ?? T.beast), amount: sign(e.delta), data: String(e.delta) });
        break;
      }
      case "pet_level": {
        if (saidBy.has(e.pet)) break;
        const pet = data.pets.find((p) => p.id === e.pet);
        const name = pet?.name ?? T.beast;
        add({
          kind: `pet_level:${e.pet}`,
          tone: e.level > e.from ? "gain" : "loss",
          icon: pet?.art[0] ?? null,
          face: true,
          label: e.level > e.from ? T.bondUp(name, bondLevelName(e.level)) : T.bondDown(name, bondLevelName(e.level)),
          amount: null,
          data: String(e.level),
        });
        break;
      }
      case "status_added": {
        const st = data.statuses.find((x) => x.id === e.status);
        add({ kind: `status:${e.status}`, tone: "loss", icon: st?.icon ?? null, label: T.status(st?.name ?? "อาการหนึ่ง"), amount: T.statusDays(e.days), data: String(e.days) });
        break;
      }
      case "flag":
        // Only a real change is told, once, as a line of atmosphere.
        if (e.set && !flagsBefore.has(e.flag)) flagSet = true;
        if (!e.set && flagsBefore.has(e.flag)) flagCleared = true;
        break;
      default:
        break;
    }
  }
  if (flagSet) add({ kind: "flag", tone: "note", icon: null, label: T.flagSet, amount: null, data: "set" });
  if (flagCleared) add({ kind: "flag", tone: "note", icon: null, label: T.flagCleared, amount: null, data: "cleared" });
  return tale;
}
