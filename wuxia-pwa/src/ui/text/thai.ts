// The one file that turns what the engine answers into Thai sentences.
//
//   REASON_TEXT   a sentence and a short form for every Reason code
//   EVENT_TEXT    a sentence for every StepEvent type
//   ACTION_LEAD   an opening line for every action type
//   *_NAME        the names of engine ids that the data files do not carry
//                 (time slots, core stats, resources, equipment slots)
//
// Every table is keyed by the engine's own union type, so when a later phase
// adds a reason code, an event type or an action, the type check fails here
// until the new case has its sentence. Nothing outside this file writes a
// sentence about game state.
//
// Voice: wuxia novel, the player is "เจ้", short enough for one line at 360px.
import type { ActionType, EquipSlot, TesterActionType, LoadErrorCode, Reason, ReasonCode, StepEvent, StepEventType } from "../../engine";
import type { BrewSize, CheckStat, CostLack, CostPart, Fire, SeekAction } from "../../engine";
import type { Action, ConditionPart, CoreStats, MonsterCard, PlayerView, TimeSlot } from "../../engine";
import type { ContributionSource, ExamStage, PetAbilityKind, PetAbilityNow, SectRank, TournamentResult } from "../../engine";
import { fillWorld, homeWorldWords, type WorldWords } from "../../engine";
import type { gameData } from "../../data";
import { P, placeNameOf } from "../world/places";
import { arrivalLine, cityNameOf, travelText } from "./travel";
import type { ElementName } from "../battle/fx";
import type { ReportKind } from "../store/fightReport";

type Data = typeof gameData;
/** What a sentence may look up: names live in the data, never in this file. */
export interface TextCtx {
  data: Data;
  /** The name of the opponent the fight is against, when a sentence needs to say it. */
  foe?: string;
  /** The hit being told is one of an ultimate's (its own wording). */
  ultimateHit?: boolean;
  /** ON-02: what the world's placeholders stand for (engine worldWords); the home city's when absent. */
  world?: WorldWords | null;
}

type Condition = Extract<Reason, { code: "location_locked" }>["unmet"];

// ---------------------------------------------------------------------------
// Names of engine ids

export const TIME_SLOT_NAME: Record<TimeSlot, string> = {
  dawn: "เช้าตรู่",
  morning: "เช้า",
  noon: "เที่ยง",
  afternoon: "บ่าย",
  evening: "ค่ำ",
  night: "ดึก",
};
/** Shown when the night slot is used up. */
export const DAY_OVER_NAME = "สิ้นวัน";

/** P4-01: the three fires of the furnace and the two sizes. */
export const FIRE_NAME: Record<Fire, string> = { low: "ไฟอ่อน", mid: "ไฟกลาง", high: "ไฟแรง" };

/** The five levels of the alchemy craft, from the level 1 the player starts at, and the five of a bond with a companion beast. */
export const ALCHEMY_LEVEL_NAME = ["หัดก่อไฟ", "คุมไฟเป็น", "รู้ใจตัวยา", "ชำนาญเตา", "ยอดหมอยา"] as const;
export const alchemyLevelName = (level: number): string =>
  ALCHEMY_LEVEL_NAME[Math.max(0, Math.min(ALCHEMY_LEVEL_NAME.length - 1, level - 1))] ?? ALCHEMY_LEVEL_NAME[0];
export const BOND_LEVEL_NAME = ["แรกรู้จัก", "เริ่มคุ้นกัน", "ไว้ใจ", "ผูกพัน", "ใจเดียวกัน"] as const;
export const bondLevelName = (level: number): string =>
  BOND_LEVEL_NAME[Math.max(0, Math.min(BOND_LEVEL_NAME.length - 1, level - 1))] ?? BOND_LEVEL_NAME[0];
export const BREW_SIZE_NAME: Record<BrewSize, string> = { small: "ทดลองเล็ก", full: "เต็มเตา" };

export const CORE_STAT_NAME: Record<keyof CoreStats, string> = {
  body: "กาย",
  qi: "ลมปราณ",
  mind: "จิต",
  wit: "ไหวพริบ",
  luck: "วาสนา",
};

export const COMBAT_STAT_NAME = { atk: "โจมตี", def: "ป้องกัน", spd: "ความเร็ว" } as const;

export const RESOURCE_NAME = {
  coins: "อีแปะ",
  fame: "ชื่อเสียง",
  contribution: "แต้มผลงาน",
  virtue: "คุณธรรม",
} as const;

export const EQUIP_SLOT_NAME: Record<EquipSlot, string> = {
  weapon: "อาวุธ",
  armor: "เกราะ",
  accessory: "เครื่องประดับ",
  relic: "ศาสตรา",
};

export const PROTAGONIST_NAME: Record<PlayerView["protagonist"], string> = {
  p_male: "ชายหนุ่ม",
  p_female: "หญิงสาว",
};

/** P4-02: a disciple's ranks, and how the tournament went. */
export const SECT_RANK_NAME: Record<SectRank, string> = { none: "ยังไม่ใช่ศิษย์", outer: "ศิษย์นอก", inner: "ศิษย์ใน" };
export const TOURNAMENT_RESULT_NAME: Record<TournamentResult, string> = {
  none: "ยังไม่ได้ประลอง",
  champion: "ชนะเลิศ",
  runner_up: "รองชนะเลิศ",
  out: "ตกรอบ",
};
const EXAM_STAGE_NAME: Record<ExamStage, string> = { qi: "ด่านปราณสะสม", wit: "ด่านไหวพริบ", body: "ด่านกาย" };
const CONTRIBUTION_FROM: Record<ContributionSource, string> = {
  offering: "จากของที่ส่งให้สำนัก",
  duty: "จากเวรของสำนัก",
  tournament: "จากชัยในการประลอง",
  exchange: "เพื่อแลกของ",
  training: "เพื่อใช้ห้องฝึก",
  breakthrough: "เพื่อทะลวงขั้นในห้องฝึก",
  neglect: "เพราะละเลยเวร",
};

/** Item kinds, for the tag in the bag. */
export const ITEM_KIND_NAME: Record<Data["items"][number]["kind"], string> = {
  weapon: "อาวุธ",
  armor: "เกราะ",
  accessory: "เครื่องประดับ",
  token: "ตราสำนัก",
  pill: "ยา",
  material: "วัตถุดิบ",
  misc: "ของทั่วไป",
  egg: "ไข่สัตว์",
  relic: "ศาสตรา",
};

// ---------------------------------------------------------------------------
// Lookups that never show an id

/** The name the player's city gives place `id`. */
const placeName = (c: TextCtx, id: string) => placeNameOf(id, c.data, c.world) || "ที่แห่งนั้น";
/** `text` with the place placeholders filled: for this context's world, else the life on screen. */
const W = (c: TextCtx, text: string) => P(text, c.world, c.data);
const itemName = (c: TextCtx, id: string) => c.data.items.find((i) => i.id === id)?.name ?? "ของชิ้นหนึ่ง";
const realmName = (c: TextCtx, order: number) => c.data.realms.find((r) => r.order === order)?.name ?? "ขั้นถัดไป";
const monsterName = (c: TextCtx, id: string) => c.data.monsters.find((m) => m.id === id)?.name ?? "คู่ต่อสู้";
/** The same, for code outside this file that has the data and an id. */
export const monsterNameOf = (data: Data, id: string): string => monsterName({ data }, id);
export const itemNameOf = (data: Data, id: string): string => itemName({ data }, id);
const skillName = (c: TextCtx, id: string) => c.data.skills.find((s) => s.id === id)?.name ?? "วิชานั้น";
// ON-03: a sect's name, from the world's data
const sectNameOf = (c: TextCtx, id: string) => c.data.world.sects.find((s) => s.id === id)?.name ?? "สำนักนั้น";
/** A skill or an ultimate by id. */
const moveName = (c: TextCtx, id: string | null) =>
  id === null
    ? "การโจมตี"
    : (c.data.skills.find((s) => s.id === id)?.name ??
      c.data.monsters.flatMap((m) => m.ultimates).find((u) => u.id === id)?.name ??
      "ท่าหนึ่ง");
/** A skill or an ultimate by id, for code outside this file that has the data. */
export const moveNameOf = (data: Data, id: string | null): string => moveName({ data }, id);
const depthName = (c: TextCtx, location: string, depth: number) =>
  c.data.locations.find((l) => l.id === location)?.depths?.find((d) => d.depth === depth)?.name ?? "ชั้นนั้น";
const eventTitle = (c: TextCtx, id: string) =>
  fillWorld(c.data.events.find((e) => e.id === id)?.title ?? "เหตุการณ์หนึ่ง", c.world ?? homeWorldWords(c.data));
const npcName = (c: TextCtx, id: string) => c.data.npcs.find((n) => n.id === id)?.name ?? "ผู้หนึ่ง";
const statusName = (c: TextCtx, id: string) => c.data.statuses.find((s) => s.id === id)?.name ?? "อาการหนึ่ง";
const qualityName = (c: TextCtx, id: string) =>
  c.data.realms.flatMap((r) => r.qualities ?? []).find((q) => q.id === id)?.name ?? "ฐานหนึ่ง";
const petName = (c: TextCtx, id: string) => c.data.pets.find((p) => p.id === id)?.name ?? "สัตว์ตัวหนึ่ง";
/** What an event check tests, by name. */
export const CHECK_STAT_NAME: Record<CheckStat, string> = {
  body: "กาย",
  qi: "ลมปราณ",
  mind: "จิต",
  wit: "ไหวพริบ",
  luck: "วาสนา",
  fame: "ชื่อเสียง",
};
/** One part of a cost, e.g. "อีแปะ 20". */
export function costPartText(p: CostPart, c: TextCtx): string {
  switch (p.kind) {
    case "coins":
      return `อีแปะ ${p.amount}`;
    case "qi":
      return `ปราณสะสม ${p.amount}`;
    case "qiCost":
      return `ลมปราณ ${p.amount}`;
    case "item":
      return `${itemName(c, p.item)} ${p.qty} ชิ้น`;
    case "hp":
      return `เลือด ${p.amount}`;
    case "time":
      return `เวลา ${p.amount} ยาม`;
  }
}
const lackText = (l: CostLack, c: TextCtx): string => {
  switch (l.kind) {
    case "item":
      return `${itemName(c, l.item)} ต้องใช้ ${l.need} มี ${l.have}`;
    case "coins":
      return `อีแปะ ต้องใช้ ${l.need} มี ${l.have}`;
    case "qi":
      return `ปราณสะสม ต้องใช้ ${l.need} มี ${l.have}`;
    case "qiCost":
      return `ลมปราณ ต้องใช้ ${l.need} มี ${l.have}`;
    // 1 hp must be left: need is the cost plus 1.
    case "hp":
      return `เลือดของเจ้าเหลือน้อยเกินจะจ่าย ต้องมีอย่างน้อย ${l.need} เจ้ามี ${l.have}`;
    case "time":
      return `วันนี้เหลือเวลาไม่พอ ต้องใช้ ${l.need} ยาม ${l.have > 0 ? `เหลือเพียง ${l.have} ยาม` : "ไม่เหลือยามแล้ว"}`;
  }
};

/** What is missing for one part of a cost, as one phrase small enough for a choice button (P3-09). */
export function lackShort(l: CostLack, c: TextCtx): string {
  switch (l.kind) {
    case "item":
      return `${itemName(c, l.item)}ไม่พอ`;
    case "coins":
      return "อีแปะไม่พอ";
    case "qi":
      return "ปราณสะสมไม่พอ";
    case "qiCost":
      return "ลมปราณไม่พอ";
    case "hp":
      return "เลือดของเจ้าน้อยเกินจะจ่าย";
    case "time":
      return l.have > 0 ? "วันนี้เหลือเวลาไม่พอ" : "วันนี้ไม่เหลือเวลาแล้ว";
  }
}
const SEEK_NONE: Record<SeekAction, string> = {
  talk: "ชาวบ้านทักทายกันตามปกติ วันนี้ไม่มีเรื่องใดให้เจ้าได้ฟังเป็นพิเศษ แต่การนั่งสงบใจกลางลานก็ทำให้ลมปราณไหลเรียบขึ้นเล็กน้อย",
  rumors: "ข่าวลือในหอสุราวันนี้ล้วนเป็นเรื่องที่เจ้ารู้อยู่แล้ว ทว่าระหว่างฟัง เจ้าก็ได้ตั้งสมาธิรวบลมปราณไปบ้าง",
  explore: "เจ้าเดินสำรวจจนทั่วแต่ไม่พบสิ่งใดผิดสังเกต มีเพียงลมหมอกที่พาลมปราณให้ซึมเข้าตัวเจ้าเล็กน้อย",
};
const who = (side: "player" | "foe", c?: TextCtx) => (side === "player" ? "เจ้า" : (c?.foe ?? "คู่ต่อสู้"));

/** Combat statuses (P2-01). */
export const STATUS_NAME: Record<"poison" | "burn" | "stun" | "slow" | "bind" | "blind" | "frost" | "silence", string> = {
  poison: "พิษ",
  burn: "ไหม้",
  stun: "มึนงง",
  slow: "เชื่องช้า",
  bind: "พันธนาการ",
  blind: "ตาพร่า",
  // ON-03
  frost: "เยือกแข็ง",
  silence: "สะกดลมปราณ",
};

/** Stats a combat effect raises or lowers (P2-01). */
export const MOD_STAT_NAME: Record<"atk" | "def" | "spd" | "dodge" | "accuracy" | "damageTaken", string> = {
  atk: "โจมตี",
  def: "ป้องกัน",
  spd: "ความเร็ว",
  dodge: "การหลบ",
  accuracy: "ความแม่น",
  damageTaken: "ความเสียหายที่รับ",
};

// ---------------------------------------------------------------------------
// Unlock conditions

/** The unmet part of a condition, as one Thai phrase. */
export function describeCondition(cond: Condition, c: TextCtx): string {
  const parts: string[] = [];
  if (cond.dayMin !== undefined) parts.push(`ต้องรอถึงวันที่ ${cond.dayMin}`);
  if (cond.realmMin !== undefined) parts.push(`ต้องบรรลุ${realmName(c, cond.realmMin)}`);
  if (cond.realmMax !== undefined) parts.push(`ต้องอยู่ไม่เกิน${realmName(c, cond.realmMax)}`);
  if (cond.hasItem !== undefined) parts.push(`ต้องมี${itemName(c, cond.hasItem)}`);
  if (cond.statMin !== undefined) {
    for (const [stat, min] of Object.entries(cond.statMin) as [keyof CoreStats, number | undefined][]) {
      if (min !== undefined) parts.push(`ต้องมี${CORE_STAT_NAME[stat]}ถึง ${min}`);
    }
  }
  if (cond.flags !== undefined) parts.push("ต้องผ่านเรื่องราวบางอย่างก่อน");
  if (cond.flagsNot !== undefined) parts.push("ต้องยังไม่เกิดเรื่องราวบางอย่าง");
  if (cond.defeat !== undefined) parts.push(`ต้องปราบอสูรที่${placeName(c, cond.defeat.location)}ให้ได้ก่อน`);
  for (const [npc, level] of Object.entries(cond.relationMin ?? {})) {
    parts.push(`ต้องสนิทกับ${npcName(c, npc)}ถึงระดับ ${level}`);
  }
  if (cond.sectRankMin !== undefined) parts.push(`ต้องเป็น${SECT_RANK_NAME[cond.sectRankMin]}ขึ้นไป`);
  if (cond.sectRankMax !== undefined) {
    parts.push(cond.sectRankMax === "none" ? "เฉพาะผู้ที่ยังไม่ได้เป็นศิษย์สำนัก" : `ต้องไม่สูงกว่า${SECT_RANK_NAME[cond.sectRankMax]}`);
  }
  if (cond.tournament !== undefined) parts.push(`ผลการประลองต้องเป็น${cond.tournament.map((r) => TOURNAMENT_RESULT_NAME[r]).join("หรือ")}`);
  // P4-03
  if (cond.hasPet !== undefined) parts.push(cond.hasPet ? "ต้องมีสัตว์คู่กาย" : "ต้องยังไม่มีสัตว์คู่กาย");
  if (cond.petIs !== undefined) parts.push(`สัตว์คู่กายต้องเป็น${cond.petIs.map((id) => petName(c, id)).join("หรือ")}`);
  if (cond.petLevelMin !== undefined) parts.push(`ต้องผูกพันกับสัตว์คู่กายถึงระดับ ${cond.petLevelMin}`);
  return parts.length > 0 ? parts.join(" และ") : "ยังไม่ถึงเวลา";
}

// ---------------------------------------------------------------------------
// Why an action cannot be done

interface ReasonSpec<R extends Reason> {
  /** A full line for the narration box. */
  sentence: (r: R, c: TextCtx) => string;
  /** A few words, small enough for inside a button. */
  short: (r: R, c: TextCtx) => string;
}

export const REASON_TEXT: { [K in ReasonCode]: ReasonSpec<Extract<Reason, { code: K }>> } = {
  invalid_action: {
    sentence: () => "ทำเช่นนั้นไม่ได้ เจ้าลองใหม่อีกครั้ง",
    short: () => "ทำไม่ได้",
  },
  unknown_location: {
    sentence: () => "ในหมู่บ้านไม่มีที่แห่งนั้น",
    short: () => "ไม่มีที่นี่",
  },
  already_here: {
    sentence: (r, c) => `เจ้าอยู่ที่${placeName(c, r.location)}แล้ว`,
    short: () => "อยู่ที่นี่",
  },
  location_locked: {
    sentence: (r, c) => `${placeName(c, r.location)}ยังเข้าไม่ได้ ${describeCondition(r.unmet, c)}`,
    short: () => "ยังล็อก",
  },
  wrong_location: {
    sentence: (r, c) => `ต้องไปที่${placeName(c, r.need)}ก่อน`,
    short: (r, c) => `ต้องไปที่${placeName(c, r.need)}`,
  },
  day_over: {
    sentence: () => "ฟ้ามืดแล้ว เจ้าควรกลับไปนอนพัก",
    short: () => "สิ้นวันแล้ว",
  },
  already_done_today: {
    sentence: () => "วันนี้เจ้าทำไปแล้ว พรุ่งนี้ค่อยมาใหม่",
    short: () => "ทำแล้ววันนี้",
  },
  unknown_item: {
    sentence: () => "เจ้าไม่รู้จักของชิ้นนั้น",
    short: () => "ไม่รู้จัก",
  },
  not_for_sale: {
    sentence: (r, c) => `ร้านนี้ไม่ขาย${itemName(c, r.item)}`,
    short: () => "ไม่ขาย",
  },
  cannot_sell: {
    sentence: (r, c) => `ไม่มีร้านใดรับซื้อ${itemName(c, r.item)}`,
    short: () => "ขายไม่ได้",
  },
  not_enough_coins: {
    sentence: (r) => `อีแปะไม่พอ ต้องใช้ ${r.need} เจ้ามี ${r.have}`,
    short: (r) => `ต้องใช้ ${r.need} อีแปะ`,
  },
  bag_full: {
    sentence: (r) => `สัมภาระเต็มแล้ว ถือได้เพียง ${r.capacity} ชนิด`,
    short: () => "สัมภาระเต็ม",
  },
  not_enough_items: {
    sentence: (r, c) => `${itemName(c, r.item)}ไม่พอ ต้องการ ${r.need} เจ้ามี ${r.have}`,
    short: () => "ของไม่พอ",
  },
  item_equipped: {
    sentence: (r, c) => `เจ้ายังสวม${itemName(c, r.item)}อยู่ ถอดก่อนจึงจะได้`,
    short: () => "ยังสวมอยู่",
  },
  home_max_level: {
    sentence: () => "เรือนของเจ้าสร้างถึงขั้นสูงสุดแล้ว",
    short: () => "สูงสุดแล้ว",
  },
  not_equipment: {
    sentence: (r, c) => `${itemName(c, r.item)}ไม่ใช่ของที่สวมใส่ได้`,
    short: () => "สวมไม่ได้",
  },
  already_equipped: {
    sentence: (r, c) => `เจ้าสวม${itemName(c, r.item)}อยู่แล้ว`,
    short: () => "สวมอยู่แล้ว",
  },
  slot_empty: {
    sentence: (r) => `ช่อง${EQUIP_SLOT_NAME[r.slot]}ของเจ้ายังว่างอยู่`,
    short: () => "ช่องว่าง",
  },
  not_open_yet: {
    sentence: () => "ทางนี้ยังไม่เปิด รออีกสักพักเถิด",
    short: () => "ยังไม่เปิด",
  },
  in_fight: {
    sentence: () => "เจ้ากำลังต่อสู้อยู่ ต้องจบศึกนี้ก่อน",
    short: () => "กำลังต่อสู้",
  },
  not_in_fight: {
    sentence: () => "ตอนนี้ไม่มีศึกให้สู้",
    short: () => "ไม่ได้ต่อสู้",
  },
  unknown_depth: {
    sentence: () => "ป่านี้ไม่มีชั้นนั้น",
    short: () => "ไม่มีชั้นนี้",
  },
  depth_locked: {
    sentence: (r, c) => `${depthName(c, r.location, r.depth)}ยังเข้าไม่ได้ ${describeCondition(r.unmet, c)}`,
    short: () => "ยังล็อก",
  },
  nothing_to_hunt: {
    sentence: () => "ยามนี้ไม่มีอสูรออกหากินที่นี่",
    short: () => "ไม่มีอสูร",
  },
  unknown_monster: {
    sentence: () => "เจ้าไม่รู้จักคู่ต่อสู้ผู้นั้น",
    short: () => "ไม่รู้จัก",
  },
  cannot_challenge: {
    sentence: (r, c) => `ยามนี้ท้าสู้${monsterName(c, r.monster)}ที่นี่ไม่ได้`,
    short: () => "ท้าไม่ได้",
  },
  respawning: {
    sentence: (r, c) => `${monsterName(c, r.monster)}ยังไม่กลับมา อีก ${r.days} วัน`,
    short: (r) => `อีก ${r.days} วัน`,
  },
  cannot_streak: {
    sentence: (r, c) => `ยามนี้ล่า${monsterName(c, r.monster)}ต่อเนื่องที่นี่ไม่ได้`,
    short: () => "ล่าต่อเนื่องไม่ได้",
  },
  streak_locked: {
    sentence: (r, c) => `ต้องชนะ${monsterName(c, r.monster)}ให้ครบ ${r.need} ครั้งก่อน เจ้าชนะแล้ว ${r.wins}`,
    short: (r) => `ชนะ ${r.wins} จาก ${r.need}`,
  },
  unknown_skill: {
    sentence: () => "เจ้าไม่รู้จักวิชานั้น",
    short: () => "ไม่รู้จักวิชา",
  },
  skill_not_learned: {
    sentence: (r, c) => `เจ้ายังไม่ได้เรียน${skillName(c, r.skill)}`,
    short: () => "ยังไม่ได้เรียน",
  },
  skill_already_learned: {
    sentence: (r, c) => `เจ้าเรียน${skillName(c, r.skill)}แล้ว`,
    short: () => "เรียนแล้ว",
  },
  skill_not_set: {
    sentence: () => "วิชานี้ไม่ได้ตั้งไว้ในช่องวิชา",
    short: () => "ไม่ได้ตั้งไว้",
  },
  not_enough_qi: {
    sentence: (r) => `ลมปราณไม่พอ ต้องใช้ ${r.need} เจ้ามี ${r.have}`,
    short: (r) => `ต้องใช้ลมปราณ ${r.need}`,
  },
  not_belt_item: {
    sentence: (r, c) => `${itemName(c, r.item)}ใส่เข็มขัดไม่ได้`,
    short: () => "ใส่เข็มขัดไม่ได้",
  },
  not_in_belt: {
    sentence: () => "ยานี้ไม่ได้อยู่ในเข็มขัด",
    short: () => "ไม่อยู่ในเข็มขัด",
  },
  item_stolen: {
    sentence: (r, c) => `${itemName(c, r.item)}ถูกฉกไปแล้ว`,
    short: () => "ถูกฉกไป",
  },
  bound: {
    sentence: () => "เจ้าถูกพันธนาการ หลบไม่ได้",
    short: () => "ถูกพันธนาการ",
  },
  cannot_run: {
    sentence: (r, c) => `หนีจาก${monsterName(c, r.monster)}ไม่ได้`,
    short: () => "หนีไม่ได้",
  },
  news_unavailable: {
    sentence: () => "หอสุรายังไม่มีข่าวของคู่ต่อสู้ผู้นี้",
    short: () => "ไม่มีข่าว",
  },
  already_known: {
    sentence: (r, c) => `เจ้ารู้เรื่อง${monsterName(c, r.monster)}ดีกว่านี้แล้ว`,
    short: () => "รู้แล้ว",
  },
  knowledge_needed: {
    sentence: () => "ต้องรู้ข่าวขั้นก่อนหน้าก่อน",
    short: () => "ต้องรู้ข่าวก่อน",
  },
  not_met: {
    sentence: () => "เจ้ายังไม่เคยสู้กับผู้นี้",
    short: () => "ยังไม่เคยพบ",
  },
  cannot_use_item: {
    sentence: (r, c) => `${itemName(c, r.item)}กินนอกการต่อสู้ไม่ได้`,
    short: () => "ใช้ไม่ได้",
  },
  no_effect: {
    sentence: (r, c) => `กิน${itemName(c, r.item)}ตอนนี้ก็ไม่เกิดผลอันใด`,
    short: () => "ไม่เกิดผล",
  },
  // P3-01
  in_event: {
    sentence: (r, c) => `เรื่อง${eventTitle(c, r.event)}ยังรอเจ้าตัดสินใจ`,
    short: () => "ต้องเลือกก่อน",
  },
  no_event: {
    sentence: () => "ตอนนี้ไม่มีเรื่องใดรอให้เจ้าตัดสินใจ",
    short: () => "ไม่มีเรื่องรอ",
  },
  wrong_event: {
    sentence: () => "เรื่องนั้นผ่านไปแล้ว",
    short: () => "ผ่านไปแล้ว",
  },
  unknown_choice: {
    sentence: () => "ไม่มีทางเลือกนั้นให้เจ้าเลือก",
    short: () => "ไม่มีทางนี้",
  },
  cannot_pay: {
    sentence: (r, c) => `เจ้ายังจ่ายไม่ไหว ${r.lacking.map((l) => lackText(l, c)).join(" ")}`,
    short: () => "จ่ายไม่ไหว",
  },
  unknown_event: {
    sentence: () => "ไม่มีเหตุการณ์นั้นในบันทึก",
    short: () => "ไม่มีเหตุการณ์",
  },
  unknown_npc: {
    sentence: () => "เจ้าไม่รู้จักผู้นั้น",
    short: () => "ไม่รู้จัก",
  },
  // P3-08: says no more than unknown_choice, so a hidden way stays hidden.
  choice_hidden: {
    sentence: () => "ไม่มีทางเลือกนั้นให้เจ้าเลือก",
    short: () => "ไม่มีทางนี้",
  },
  // P3-02: breakthroughs and pills. Plain sentences; P3-03 polishes them.
  realm_max: {
    sentence: () => "เจ้าถึงขั้นสูงสุดที่ทางนี้พาไปได้แล้ว",
    short: () => "ถึงขั้นสูงสุด",
  },
  qi_short: {
    sentence: (r) => `ปราณสะสมยังไม่พอทะลวงขั้น ต้องมี ${r.need} เจ้ามี ${r.have}`,
    short: (r) => `ต้องมีปราณสะสม ${r.need}`,
  },
  realm_locked: {
    sentence: (r, c) => `ยังทะลวงสู่${realmName(c, r.realm)}ไม่ได้ ${describeCondition(r.unmet, c)}`,
    short: () => "เงื่อนไขยังไม่ครบ",
  },
  not_breakthrough_pill: {
    sentence: (r, c) => `${itemName(c, r.item)}ไม่ช่วยในการทะลวงขั้น`,
    short: () => "ไม่ใช่ยาทะลวง",
  },
  no_breakthrough_pill: {
    sentence: (r, c) => `เจ้าไม่มี${itemName(c, r.item)}ติดตัว`,
    short: () => "ไม่มียา",
  },
  stat_not_chosen: {
    sentence: () => "เจ้าต้องเลือกก่อนว่าจะเสริมค่าใดเมื่อทะลวงสำเร็จ",
    short: () => "ต้องเลือกค่า",
  },
  pill_daily_limit: {
    sentence: (r, c) => `วันนี้เจ้ากิน${itemName(c, r.item)}ครบ ${r.limit} เม็ดแล้ว พรุ่งนี้ค่อยกินใหม่`,
    short: () => "ครบวันนี้แล้ว",
  },
  pill_max_uses: {
    sentence: (r, c) => `${itemName(c, r.item)}ไม่ส่งผลต่อเจ้าอีกแล้ว เจ้ากินครบ ${r.limit} เม็ด`,
    short: () => "กินครบแล้ว",
  },
  // P4-01: foundation pills of several grades
  foundation_pill_needed: {
    sentence: (r, c) => `เจ้ามียาสร้างฐานหลายระดับ ต้องเลือกก่อนว่าจะกลืนเม็ดใด ${r.options.map((id) => itemName(c, id)).join(" หรือ ")}`,
    short: () => "ต้องเลือกยาสร้างฐาน",
  },
  not_foundation_pill: {
    sentence: (r, c) => `${itemName(c, r.item)}ไม่ใช่ยาสร้างฐาน`,
    short: () => "ไม่ใช่ยาสร้างฐาน",
  },
  foundation_pill_unused: {
    sentence: (r, c) => `ก้าวนี้ยังไม่ต้องใช้${itemName(c, r.item)} เก็บไว้ก่อนเถิด`,
    short: () => "ยังไม่ต้องใช้",
  },
  // P4-01: alchemy. A recipe is named by the pill it makes.
  unknown_recipe: {
    sentence: () => "ในตำราหมอยาไม่มีสูตรเช่นนั้น",
    short: () => "ไม่มีสูตรนี้",
  },
  recipe_known: {
    sentence: (r, c) => `สูตร${itemName(c, r.recipe)}เจ้าเรียนมาแล้ว`,
    short: () => "รู้แล้ว",
  },
  recipe_not_taught: {
    sentence: (r, c) => `หมอยาไม่สอนสูตร${itemName(c, r.recipe)} เจ้าต้องไปหามาทางอื่น`,
    short: () => "ไม่มีสอน",
  },
  recipe_locked: {
    sentence: (r, c) => `หมอยายังไม่ยอมถ่ายทอดสูตร${itemName(c, r.recipe)} ${describeCondition(r.unmet, c)}`,
    short: () => "ยังไม่ถ่ายทอด",
  },
  no_furnace: {
    sentence: (r, c) => {
      const home = c.data.locations.find((l) => l.id === "home")?.levels?.find((l) => l.furnace === true)?.name;
      const places = r.places.map((id) => placeName(c, id)).join(" ");
      return `ที่นี่ไม่มีเตาปรุงยา${places ? ` เจ้าปรุงได้ที่${places}` : ""}${home ? `${places ? " หรือ" : " เจ้าปรุงได้"}ที่เรือนพักเมื่ออัปเกรดเป็น$เรือนพัก` : ""}`;
    },
    short: () => "ไม่มีเตา",
  },
  recipe_not_learned: {
    sentence: (r, c) => `เจ้ายังไม่รู้สูตร${itemName(c, r.recipe)} ไปเรียนที่เรือนหมอยาก่อน`,
    short: () => "ยังไม่รู้สูตร",
  },
  alchemy_too_low: {
    sentence: (r, c) => `ฝีมือปรุงยาของเจ้ายังไม่ถึง สูตร${itemName(c, r.recipe)}ต้องถึงระดับ ${r.need} (${alchemyLevelName(r.need)}) เจ้าอยู่ระดับ ${r.have} (${alchemyLevelName(r.have)})`,
    short: (r) => `ต้องฝีมือระดับ ${r.need}`,
  },
  missing_ingredients: {
    sentence: (r, c) => `วัตถุดิบไม่พอ ${r.lacking.map((l) => `${itemName(c, l.item)} ต้องใช้ ${l.need} เจ้ามี ${l.have}`).join(" · ")}`,
    short: () => "วัตถุดิบไม่พอ",
  },
  choice_needed: {
    sentence: (r, c) => `ต้องเลือกก่อนว่าจะใส่${r.options.map((id) => itemName(c, id)).join("หรือ")}`,
    short: () => "ต้องเลือกวัตถุดิบ",
  },
  bad_choice: {
    sentence: (r, c) => `สูตรนี้ใช้${itemName(c, r.item)}ไม่ได้`,
    short: () => "ใช้ของนี้ไม่ได้",
  },
  single_brew: {
    sentence: (r, c) => `${itemName(c, r.recipe)}ปรุงได้ครั้งละเม็ดเดียว ใส่ให้เต็มเตาไม่ได้`,
    short: () => "ปรุงได้ทีละเม็ด",
  },
  not_craftable: {
    sentence: (r, c) => `ช่างไม่รับทำ${itemName(c, r.item)}`,
    short: () => "ช่างไม่รับทำ",
  },
  // P4-02: the sect. Plain sentences; P4-04 polishes them.
  not_disciple: {
    sentence: () => "เรื่องนี้เป็นของศิษย์สำนัก เจ้าต้องสอบเข้าให้ผ่านเสียก่อน",
    short: () => "ต้องเป็นศิษย์",
  },
  already_disciple: {
    sentence: (r) => `เจ้าเป็น${SECT_RANK_NAME[r.rank]}อยู่แล้ว ไม่ต้องสอบอีก`,
    short: () => "เป็นศิษย์แล้ว",
  },
  exam_wait: {
    sentence: (r) => `ผู้คุมสอบให้เจ้ากลับมาสอบใหม่ในวันที่ ${r.day}`,
    short: (r) => `สอบใหม่วันที่ ${r.day}`,
  },
  // ON-02
  unknown_sect: {
    sentence: () => "สำนักนี้ไม่มีสาขาในเมืองของเจ้า เจ้าสอบเข้าได้เฉพาะสำนักที่เปิดลานอยู่ที่นี่",
    short: () => "ไม่มีสาขาที่นี่",
  },
  rank_max: {
    sentence: (r) => `เจ้าเป็น${SECT_RANK_NAME[r.rank]} สูงสุดที่สำนักสาขาจะให้ได้แล้ว`,
    short: () => "สูงสุดแล้ว",
  },
  promotion_locked: {
    sentence: (r, c) => {
      const parts: string[] = [];
      if (r.earned.have < r.earned.need) parts.push(`แต้มผลงานที่เคยได้ ${r.earned.have}/${r.earned.need}`);
      if (r.realm.have < r.realm.need) parts.push(`ต้องบรรลุ${realmName(c, r.realm.need)}`);
      return `ยังเลื่อนเป็นศิษย์ในไม่ได้ ${parts.join(" และ")}`;
    },
    short: () => "ยังเลื่อนไม่ได้",
  },
  not_enough_contribution: {
    sentence: (r) => `แต้มผลงานไม่พอ ต้องใช้ ${r.need} เจ้ามี ${r.have}`,
    short: (r) => `ต้องใช้ ${r.need} แต้ม`,
  },
  not_offering: {
    sentence: (r, c) => `สำนักไม่รับ${itemName(c, r.item)}`,
    short: () => "สำนักไม่รับ",
  },
  duty_done_today: {
    sentence: () => "วันนี้เจ้าทำเวรของสำนักไปแล้ว พรุ่งนี้ค่อยมาใหม่",
    short: () => "ทำเวรแล้ววันนี้",
  },
  unknown_offer: {
    sentence: () => "สำนักไม่มีสิ่งนั้นให้แลก",
    short: () => "ไม่มีให้แลก",
  },
  rank_too_low: {
    sentence: (r) => `ต้องเป็น${SECT_RANK_NAME[r.need]}ขึ้นไป เจ้ายังเป็น${SECT_RANK_NAME[r.have]}`,
    short: (r) => `เฉพาะ${SECT_RANK_NAME[r.need]}`,
  },
  realm_too_low: {
    sentence: (r, c) => `ต้องบรรลุ${realmName(c, r.need)}ก่อนจึงจะลงประลองได้`,
    short: (r, c) => `ต้องถึง${realmName(c, r.need)}`,
  },
  tournament_done: {
    sentence: () => "การประลองศิษย์ใหม่ลงได้เพียงครั้งเดียว เจ้าลงไปแล้ว",
    short: () => "ลงไปแล้ว",
  },
  tournament_hours: {
    sentence: (r) => `การประลองเปิดรับเฉพาะเช้าตรู่ถึงยาม${TIME_SLOT_NAME[r.last]} วันนี้สายเกินไปแล้ว`,
    short: () => "สายเกินไป",
  },
  in_tournament: {
    sentence: () => "การประลองยังไม่จบ ระหว่างรอบเจ้าทำได้เพียงจัดวิชา เข็มขัด ของสวมใส่ กินยา แล้วขึ้นเวทีรอบถัดไป",
    short: () => "ยังประลองอยู่",
  },
  not_between_rounds: {
    sentence: () => "ตอนนี้ไม่มีรอบใดรอให้เจ้าขึ้นเวที",
    short: () => "ไม่มีรอบรอ",
  },
  // P4-03
  no_pet: {
    sentence: () => "เจ้ายังไม่มีสัตว์คู่กายให้ป้อน",
    short: () => "ไม่มีสัตว์คู่กาย",
  },
  pet_wont_eat: {
    sentence: (r, c) => `${petName(c, r.pet)}ดม ๆ ${itemName(c, r.item)}แล้วหันหน้าหนี มันไม่กินของนี้`,
    short: () => "มันไม่กิน",
  },
  pet_feed_limit: {
    sentence: () => "วันนี้มันอิ่มจนพุงกาง ป้อนอีกก็ไม่ได้ความผูกพันเพิ่ม รอพรุ่งนี้เถิด",
    short: () => "อิ่มแล้ววันนี้",
  },
  // ON-08: the stable and eggs
  unknown_beast: {
    sentence: () => "ในคอกของเจ้าไม่มีสัตว์ตัวนั้น",
    short: () => "ไม่มีตัวนี้ในคอก",
  },
  already_following: {
    sentence: () => "สัตว์ตัวนี้เดินตามเจ้าอยู่แล้ว",
    short: () => "ติดตามอยู่แล้ว",
  },
  pet_is_follower: {
    sentence: () => "ตัวที่ติดตามเจ้าอยู่ขายไม่ได้ ให้ตัวอื่นติดตามที่เรือนก่อน แล้วค่อยพามันมาตลาด",
    short: () => "ตัวติดตามขายไม่ได้",
  },
  stable_full: {
    sentence: (r) => `คอกของเจ้าเต็มแล้ว ทั้ง ${r.capacity} ช่องมีเจ้าของหมด ไข่ที่กำลังฟักก็นับเป็นหนึ่งช่อง ขยายเรือนหรือปล่อยสัตว์สักตัวเสียก่อน`,
    short: () => "คอกเต็ม",
  },
  nest_taken: {
    sentence: (r, c) => `รังฟักยังมี${itemName(c, r.egg)}กกอยู่ รังหนึ่งกกได้ครั้งละฟองเดียว`,
    short: () => "รังไม่ว่าง",
  },
  not_an_egg: {
    sentence: (r, c) => `${itemName(c, r.item)}ไม่ใช่ไข่ เอาไปกกก็ไม่มีวันฟักออกมาเป็นตัว`,
    short: () => "ไม่ใช่ไข่",
  },
  no_arrival: {
    sentence: () => "ไม่มีสัตว์ตัวใดรอเจ้าตัดสินใจอยู่",
    short: () => "ไม่มีตัวที่รออยู่",
  },
  // P4-08: training a core stat
  not_training_place: {
    sentence: (r, c) => `ที่นี่ไม่มีที่ให้ฝึกค่าพลัง เจ้าฝึกได้ที่${r.places.map((p) => placeName(c, p)).join(" หรือ")}`,
    short: () => "ฝึกที่นี่ไม่ได้",
  },
  stat_at_cap: {
    sentence: (r, c) =>
      `${CORE_STAT_NAME[r.stat]}ของเจ้าถึง ${r.cap} ซึ่งสูงสุดที่ฝึกได้ใน${realmName(c, r.realm)}แล้ว ต้องทะลวงขั้นก่อนจึงฝึกต่อได้`,
    short: (r) => `ถึงเพดาน ${r.cap} แล้ว`,
  },
  // ON-03
  former_sect: {
    sentence: (r, c) => `${sectNameOf(c, r.sect)}ไม่รับศิษย์ที่เคยจากไปกลับเข้าสำนักอีก`,
    short: () => "ไม่รับกลับ",
  },
  stigma_refused: {
    sentence: (r, c) => `${sectNameOf(c, r.sect)}เป็นหนึ่งในเก้าสำนัก ไม่รับคนที่มีตราบาปติดตัว (ตราบาป ${r.stigma})`,
    short: () => "มีตราบาป",
  },
  skill_sealed: {
    sentence: (r, c) => `${skillName(c, r.skill)}ถูกผนึกไว้ตั้งแต่เจ้าจากสำนัก ยังจำได้แต่ใช้ไม่ได้`,
    short: () => "ถูกผนึก",
  },
  silenced: {
    sentence: () => "ลมปราณของเจ้าถูกสะกด ใช้วิชาไม่ได้ ได้แต่โจมตีธรรมดา",
    short: () => "ถูกสะกดลมปราณ",
  },
  // ON-09: every line is the data's (world/empire.json travel.words)
  unknown_city: {
    sentence: (_r, c) => travelText(c.data, "unknownCity"),
    short: (_r, c) => travelText(c.data, "unknownShort"),
  },
  same_city: {
    sentence: (r, c) => travelText(c.data, "sameCity", { city: cityNameOf(c.data, r.city) }),
    short: (_r, c) => travelText(c.data, "here"),
  },
  no_coins: {
    sentence: (r, c) => travelText(c.data, "noCoins", { coins: r.need }),
    short: (r, c) => travelText(c.data, "coins", { coins: r.need }),
  },
  busy: {
    sentence: (_r, c) => travelText(c.data, "busy"),
    short: (_r, c) => travelText(c.data, "busyShort"),
  },
  not_your_sect: {
    sentence: (_r, c) => travelText(c.data, "notYourSect"),
    short: (_r, c) => travelText(c.data, "sectShort"),
  },
  not_home_city: {
    sentence: (r, c) => travelText(c.data, "notHomeCity", { city: cityNameOf(c.data, r.city), place: placeName(c, c.data.world.empire.travel.inn.place) }),
    short: (_r, c) => travelText(c.data, "homeShort"),
  },
};

type AnySpec = ReasonSpec<Reason>;
const reasonSpec = (r: Reason): AnySpec => REASON_TEXT[r.code] as unknown as AnySpec;

export const reasonSentence = (r: Reason, c: TextCtx): string => W(c, reasonSpec(r).sentence(r, c));
export const reasonShort = (r: Reason, c: TextCtx): string => reasonSpec(r).short(r, c);


// ---------------------------------------------------------------------------
// The fight, told as a novel (P2-03)
//
// One sentence per thing that happened, at most about a line and a half at
// 360px (the test measures the longest). The frequent events have three
// wordings; which one is used comes from the round and the event's own
// numbers, never from a random draw, so a replay reads the same. A word between
// the EM marks is the one the screen draws in red.

const EM_OPEN = "\u2039";
const EM_CLOSE = "\u203A";
const em = (text: string) => `${EM_OPEN}${text}${EM_CLOSE}`;
/** A sentence without the marks, for places that cannot draw them. */
export const plain = (text: string): string => text.replaceAll(EM_OPEN, "").replaceAll(EM_CLOSE, "");
/** A sentence cut at its marks: [text, emphasised, text, ...]. Odd positions are the emphasised ones. */
export function emphasis(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  for (let open = rest.indexOf(EM_OPEN); open >= 0; open = rest.indexOf(EM_OPEN)) {
    const close = rest.indexOf(EM_CLOSE, open);
    if (close < 0) break;
    out.push(rest.slice(0, open), rest.slice(open + 1, close));
    rest = rest.slice(close + 1);
  }
  out.push(rest);
  return out;
}

const pick = <T,>(options: readonly T[], seed: number): T => options[Math.abs(Math.trunc(seed)) % options.length] as T;

type Ev<K extends StepEventType> = Extract<StepEvent, { type: K }>;

const moveOf = (c: TextCtx, id: string | null) => (id === null ? null : moveName(c, id));

export function hitLine(e: Ev<"fight_hit">, c: TextCtx, seed: number, withTags = false): string {
  const foe = who("foe", c);
  const d = e.damage;
  const move = moveOf(c, e.move);
  let line: string;
  if (e.by === "player") {
    line =
      move === null
        ? pick(
            [
              `เจ้าฟาดเข้าเต็มแรง ${foe}เสียเลือด ${d}`,
              `เจ้าพุ่งเข้าประชิด โจมตี${foe} เสียเลือด ${d}`,
              `${foe}เซถอยเมื่อโดนเจ้าโจมตี เสียเลือด ${d}`,
            ],
            seed,
          )
        : pick(
            [
              `เจ้าซัด${em(move)} ${foe}เสียเลือด ${d}`,
              `${em(move)}ของเจ้ากระแทกเต็มแรง ${foe}เสียเลือด ${d}`,
              `เจ้าเปลี่ยนท่าใช้${em(move)} ${foe}เซถอย เสียเลือด ${d}`,
            ],
            seed,
          );
  } else if (e.guarded) {
    line = pick(
      [
        `เจ้าตั้งรับไว้ทัน เสียเลือดเพียง ${d}`,
        `ลมปราณช่วยรับแรงปะทะ เจ้าเสียเลือด ${d}`,
        `เจ้ายกแขนกันไว้ได้ เสียเลือด ${d}`,
      ],
      seed,
    );
  } else if (move === null) {
    line = pick(
      [
        `${foe}พุ่งเข้าโจมตี เจ้าเสียเลือด ${d}`,
        `${foe}ฟาดเข้าใส่เจ้าเต็มแรง เสียเลือด ${d}`,
        `เจ้าโดน${foe}โจมตีอย่างจัง เสียเลือด ${d}`,
      ],
      seed,
    );
  } else if (c.ultimateHit === true) {
    line = pick(
      [
        `${em(move)}ถาโถมใส่เจ้า เสียเลือด ${d}`,
        `แรงปะทะของ${em(move)}สะเทือนทั้งร่าง เจ้าเสียเลือด ${d}`,
        `เจ้ากัดฟันทนรับ${em(move)} เสียเลือด ${d}`,
      ],
      seed,
    );
  } else {
    line = pick(
      [
        `${foe}ใช้${em(move)} เจ้าเสียเลือด ${d}`,
        `${em(move)}ของ${foe}กระแทกเข้าที่เจ้า เสียเลือด ${d}`,
        `เจ้าเซไปเมื่อโดน${em(move)} เสียเลือด ${d}`,
      ],
      seed,
    );
  }
  if (e.crit) line += withTags ? " คริติคอล" : " โดนจุดอ่อน!";
  if (withTags && e.advantage === "strong") line += " ได้เปรียบธาตุ";
  if (withTags && e.advantage === "weak") line += " เสียเปรียบธาตุ";
  return line;
}

export function missLine(e: Ev<"fight_miss">, c: TextCtx, seed: number): string {
  const foe = who("foe", c);
  if (e.cause === "blind") return e.by === "player" ? "เจ้าตาพร่า โจมตีพลาดเป้า" : `${foe}ตาพร่า โจมตีพลาดเป้า`;
  if (e.target === "foe") {
    return pick([`${foe}หลบการโจมตีของเจ้าได้`, `เจ้าฟาดพลาด ${foe}สะบัดตัวหลบ`, "ท่าของเจ้าฟาดเข้าที่ว่างเปล่า"], seed);
  }
  return pick(["เจ้าเบี่ยงตัวหลบได้อย่างฉิวเฉียด", `การโจมตีของ${foe}ผ่านไปอย่างฉิวเฉียด`, `เจ้าก้าวหลบ ${foe}ฟาดถูกแต่อากาศ`], seed);
}

export function turnLine(e: Ev<"fight_turn">, c: TextCtx, seed: number): string {
  const foe = who("foe", c);
  const move = moveOf(c, e.move) ?? "ท่าหนึ่ง";
  const w = who(e.side, c);
  switch (e.kind) {
    case "attack":
      return `${w}โจมตี`;
    case "skill":
      return `${w}ใช้${em(move)}`;
    case "guard":
      return "เจ้าตั้งท่ารับ ลมปราณห่อหุ้มกาย";
    case "dodge":
      return "เจ้าย่อตัวเตรียมหลบ ตามองเขม็ง";
    case "item":
      return `เจ้ากลืน${e.item === null ? "ยา" : itemName(c, e.item)}`;
    case "run":
      return "เจ้าหันหลังพยายามถอยหนี";
    case "charge":
      return e.ultimate
        ? pick(
            [
              `${foe}ตั้งท่านิ่ง รวมพลัง${em(move)}`,
              `ลมหยุดนิ่ง ${foe}กำลังรวมพลัง${em(move)}`,
              `${foe}สูดลมลึก รวมพลัง${em(move)}`,
            ],
            seed,
          )
        : `${foe}เริ่มรวมพลังใช้${em(move)}`;
    case "gathering":
      return pick([`${foe}ยังรวมพลังอยู่ ลมปราณรอบกายแน่นขึ้น`, `พลังของ${foe}ก่อตัวหนักขึ้นเรื่อย ๆ`], seed);
    case "release":
      return `${foe}ปล่อย${em(move)}!`;
    case "stunned":
      return `${w}มึนงง เสียตานี้`;
    case "taunt":
      return `${foe}หัวเราะเยาะเจ้า เสียตานี้ไปเปล่า ๆ`;
    case "wasted":
      return `${foe}ทำท่าแต่ไม่มีสิ่งใดเกิดขึ้น`;
    case "escape":
      return `${foe}หนีไป`;
  }
}

export function statusLine(e: Ev<"fight_status">, c: TextCtx): string {
  const name = STATUS_NAME[e.status];
  switch (e.change) {
    case "added":
      return `${who(e.target, c)}ติด${name}`;
    case "removed":
      return `${name}บน${who(e.target, c)}หายไป`;
    case "resisted":
      return `เจ้าต้านทาน${name}ได้`;
    case "immune":
      return `ของสวมใส่กัน${name}ให้เจ้า`;
  }
}

export function modLine(e: Ev<"fight_mod">, c: TextCtx): string {
  return `${MOD_STAT_NAME[e.stat]}ของ${who(e.target, c)}${e.value >= 0 ? "เพิ่มขึ้น" : "ลดลง"} ${e.turns} ตา`;
}

export function tickLine(e: Ev<"fight_tick">, c: TextCtx): string {
  return e.status === "poison"
    ? `พิษกำเริบ ${who(e.target, c)}เสียเลือด ${e.damage}`
    : `เปลวไฟแผดเผา ${who(e.target, c)}เสียเลือด ${e.damage}`;
}

// ---------------------------------------------------------------------------
// What happened

export const EVENT_TEXT: { [K in StepEventType]: (e: Extract<StepEvent, { type: K }>, c: TextCtx) => string } = {
  traveled: (e, c) => `เจ้าเดินทางถึง${placeName(c, e.to)}`,
  // ON-09: the road's line, then what the city says to whoever arrives
  journeyed: (e, c) =>
    [travelText(c.data, "journeyed", { days: e.days, coins: e.coins, city: cityNameOf(c.data, e.to) }), arrivalLine(c.data, e.to)].filter((x) => x !== "").join(" "),
  inn_rested: (e, c) => travelText(c.data, "innRested", { place: placeName(c, e.place), coins: e.coins }),
  time_passed: (e) =>
    e.slot === null ? "ฟ้ามืดสนิท ยามของวันนี้หมดแล้ว" : `เวลาล่วงไป บัดนี้ยาม${TIME_SLOT_NAME[e.slot]}`,
  new_day: (e) => `วันที่ ${e.day} เริ่มต้นขึ้น`,
  restored: () => "เลือดและลมปราณของเจ้าฟื้นเต็มที่",
  coins: (e) => (e.delta >= 0 ? `ได้อีแปะ ${e.delta} รวมเป็น ${e.total}` : `จ่ายอีแปะ ${-e.delta} เหลือ ${e.total}`),
  cultivated_qi: (e) =>
    e.delta >= 0 ? `ปราณสะสมเพิ่ม ${e.delta} รวมเป็น ${e.total}` : `ปราณสะสมลด ${-e.delta} เหลือ ${e.total}`,
  item: (e, c) =>
    e.delta >= 0
      ? `ได้${itemName(c, e.item)} ${e.delta} ชิ้น มีอยู่ ${e.total}`
      : `เสีย${itemName(c, e.item)} ${-e.delta} ชิ้น เหลือ ${e.total}`,
  home_upgraded: (e, c) => {
    const name = c.data.locations.find((l) => l.id === "home")?.levels?.find((l) => l.level === e.level)?.name;
    return name === undefined ? "เรือนของเจ้าได้รับการต่อเติมแล้ว" : `เรือนของเจ้าเป็น${name}แล้ว`;
  },
  equipped: (e, c) =>
    e.replaced === null
      ? `เจ้าสวม${itemName(c, e.item)}ที่ช่อง${EQUIP_SLOT_NAME[e.slot]}`
      : `เจ้าสวม${itemName(c, e.item)}แทน${itemName(c, e.replaced)}`,
  relic_awakened: (e, c) =>
    `${itemName(c, e.relic)}ตื่นขึ้น ${skillName(c, e.skill)}ของเจ้าสำแดงร่างตื่น` +
    (e.opening ? " ท่าเปิดแรงกว่าทุกครั้ง" : "") +
    (e.bound ? ` ${itemName(c, e.relic)}ผูกกับเจ้าแล้ว` : ""),
  unequipped: (e, c) => `เจ้าถอด${itemName(c, e.item)}ออกจากช่อง${EQUIP_SLOT_NAME[e.slot]}`,
  fight_started: (e, c) => `${monsterName(c, e.foe)}ขวางทางเจ้า`,
  foe_entered: (e, c) => `${monsterName(c, e.foe)}อีกตัวพุ่งเข้ามา`,
  fight_round: (e) => `ตาที่ ${e.round}`,
  fight_turn: (e, c) => plain(turnLine(e, c, 0)),
  fight_hit: (e, c) => plain(hitLine(e, c, 0, true)),
  fight_miss: (e, c) => plain(missLine(e, c, 0)),
  fight_status: (e, c) => plain(statusLine(e, c)),
  fight_mod: (e, c) => plain(modLine(e, c)),
  fight_tick: (e, c) => plain(tickLine(e, c)),
  fight_heal: (e, c) => plain(`${who(e.target, c)}ฟื้นเลือด ${e.amount}`),
  fight_qi: (e) => (e.delta >= 0 ? `ลมปราณของเจ้าเพิ่ม ${e.delta}` : `ลมปราณของเจ้าลด ${-e.delta}`),
  fight_interrupt: (e, c) =>
    e.success ? `เจ้าขัดจังหวะ${moveName(c, e.move)}ได้สำเร็จ` : `แรงไม่พอจะขัดจังหวะ${moveName(c, e.move)}`,
  fight_phase: (e, c) => `${monsterName(c, e.foe)}คลั่ง พลังเปลี่ยนไป`,
  fight_stolen: (e, c) => `${c.foe ?? "คู่ต่อสู้"}ฉก${itemName(c, e.item)}ไป ${e.qty} ชิ้น`,
  fight_run: (e) => (e.success ? "เจ้าหนีพ้น" : "เจ้าหนีไม่พ้น"),
  foe_defeated: (e, c) => (e.escaped ? `${monsterName(c, e.foe)}ยอมแพ้และหนีไป` : `เจ้าปราบ${monsterName(c, e.foe)}ได้`),
  fight_ended: (e) => {
    switch (e.outcome) {
      case "won":
        return "เจ้าชนะศึกนี้";
      case "lost":
        return "เจ้าพ่ายแพ้และหมดสติ";
      case "fled":
        return "เจ้าถอยออกจากศึก";
      case "foe_fled":
        return "คู่ต่อสู้หนีไปได้ ศึกจบลง";
      case "time_up":
        return "หมดเวลาของศึกนี้ คู่ต่อสู้ยังยืนอยู่";
    }
  },
  loot_lost: (e, c) => `สัมภาระเต็ม เจ้าต้องทิ้ง${itemName(c, e.item)}ไว้`,
  knowledge: (e, c) =>
    e.level === 0 ? `เจ้าพบ${monsterName(c, e.monster)}เป็นครั้งแรก` : `เจ้ารู้จัก${monsterName(c, e.monster)}มากขึ้น ขั้น ${e.level}`,
  carried_home: (e, c) =>
    e.place === undefined ? `มีคนหามเจ้ากลับเรือนพัก อีแปะหายไป ${e.coinsLost}` : travelText(c.data, "carriedAway", { place: placeName(c, e.place), coins: e.coinsLost }),
  streak_summary: (e, c) =>
    `ล่า${monsterName(c, e.monster)}ต่อเนื่อง ชนะ ${e.won} จาก ${e.fought} ครั้ง เสียเลือด ${e.hpLost}`,
  skill_learned: (e, c) => `เจ้าเรียนรู้${skillName(c, e.skill)}`,
  loadout_set: (e, c) => (e.skill === null ? `ช่องวิชาที่ ${e.slot + 1} ว่างลง` : `เจ้าตั้ง${skillName(c, e.skill)}ไว้ในช่องที่ ${e.slot + 1}`),
  belt_set: (e, c) => (e.item === null ? `ช่องเข็มขัดที่ ${e.slot + 1} ว่างลง` : `เจ้าเหน็บ${itemName(c, e.item)}ไว้ที่เข็มขัด`),
  item_used: (e, c) =>
    `เจ้ากิน${itemName(c, e.item)}${e.hpGained > 0 ? ` ฟื้นเลือด ${e.hpGained}` : ""}${e.qiGained > 0 ? ` ฟื้นลมปราณ ${e.qiGained}` : ""}`,
  // Nothing at risk is nothing to tell: the empty line is dropped by `narrate`.
  outing_lost: (e, c) =>
    e.items.length === 0
      ? ""
      : `ของที่เจ้าหามาได้ในป่ารอบนี้ถูกริบไปเสียสิ้น: ${e.items.map((x) => `${itemName(c, x.item)} ${x.qty} ชิ้น`).join(" ")}`,
  // P3-01: events. Plain sentences; P3-03 polishes them.
  event_started: (e, c) => `เรื่อง${eventTitle(c, e.event)}ผุดขึ้นตรงหน้าเจ้า`,
  event_check: (e) =>
    `เจ้าฝากชะตาไว้กับ${CHECK_STAT_NAME[e.stat]} โอกาส ${e.chance}% ${e.success ? "ฟ้าเป็นใจ สำเร็จ" : "ฟ้าไม่เป็นใจ พลาดท่า"}`,
  event_outcome: (e) => e.text,
  event_ended: (e, c) => `เรื่อง${eventTitle(c, e.event)}ผ่านไปแล้ว`,
  event_none: (e) => SEEK_NONE[e.action],
  casting_qi: (e) => (e.delta >= 0 ? `ลมปราณเพิ่ม ${e.delta} เป็น ${e.total}` : `ลมปราณลด ${-e.delta} เหลือ ${e.total}`),
  virtue: (e) => (e.delta >= 0 ? `คุณธรรมเพิ่ม ${e.delta} เป็น ${e.total}` : `คุณธรรมลด ${-e.delta} เหลือ ${e.total}`),
  fame: (e) => (e.delta >= 0 ? `ชื่อเสียงเพิ่ม ${e.delta} เป็น ${e.total}` : `ชื่อเสียงลด ${-e.delta} เหลือ ${e.total}`),
  stat: (e) =>
    e.delta >= 0
      ? `${CORE_STAT_NAME[e.stat]}ของเจ้าเพิ่ม ${e.delta} เป็น ${e.total}`
      : `${CORE_STAT_NAME[e.stat]}ของเจ้าลด ${-e.delta} เหลือ ${e.total}`,
  relation: (e, c) =>
    e.delta >= 0 ? `${npcName(c, e.npc)}มองเจ้าด้วยสายตาที่อ่อนลง` : `${npcName(c, e.npc)}มองเจ้าด้วยสายตาที่เย็นลง`,
  flag: (e) => (e.set ? "เรื่องนี้จะติดอยู่ในความทรงจำของผู้คน" : "เรื่องเก่าเริ่มเลือนไปจากความทรงจำ"),
  unlocked: (e, c) => {
    switch (e.kind) {
      case "recipe":
        return `เจ้าได้สูตร${itemName(c, e.id)}`;
      case "location":
        return `เจ้ารู้ทางไป${placeName(c, e.id)}แล้ว`;
      case "pet":
        // pet_joined, which always follows, tells it.
        return "";
    }
  },
  status_added: (e, c) => `เจ้าติดอาการ${statusName(c, e.status)} อีก ${e.days} วัน`,
  status_ended: (e, c) => `อาการ${statusName(c, e.status)}ของเจ้าจางหายไปแล้ว`,
  // P3-08. Plain sentences; P3-06 polishes them.
  hp: (e) =>
    e.delta >= 0 ? `เลือดของเจ้าฟื้นขึ้น ${e.delta} เป็น ${e.total}/${e.max}` : `เจ้าเสียเลือด ${-e.delta} เหลือ ${e.total}/${e.max}`,
  time_spent: (e) =>
    e.slot === null
      ? `เวลาล่วงไป ${e.slots} ยาม ฟ้ามืดสนิท ยามของวันนี้หมดแล้ว`
      : `เวลาล่วงไป ${e.slots} ยาม บัดนี้ยาม${TIME_SLOT_NAME[e.slot]}`,
  // P3-02: breakthroughs. Plain sentences; P3-03 polishes them.
  breakthrough_rolled: (e, c) =>
    `เจ้าฝ่าด่านสู่${realmName(c, e.to)} โอกาส ${e.chance}% ${e.success ? "ลมปราณหลอมรวมสำเร็จ" : "ลมปราณตีกลับ"}`,
  breakthrough_failed: (e) =>
    `ปราณสะสมสลายไป ${e.qiLost} แต่ทุกครั้งที่ล้ม ด่านถัดไปก็คุ้นเคยขึ้น (ล้มมาแล้ว ${e.fails} ครั้ง)`,
  realm_reached: (e, c) => `เจ้าก้าวสู่${realmName(c, e.realm)} เลือดและลมปราณเต็มเปี่ยม`,
  foundation_set: (e, c) => `รากฐานของเจ้าเป็น${qualityName(c, e.quality)}`,
  chapter_ended: (e) => `บทที่ ${e.chapter} ของเส้นทางเจ้าจบลงแล้ว แต่หนทางยังทอดยาว เจ้าเดินต่อได้`,
  // P4-01
  brew_rolled: (e, c) =>
    e.success
      ? `${FIRE_NAME[e.fire]} โอกาส ${e.chance}% ยาเข้าที่ เจ้าได้${itemName(c, e.product)} ${e.qty} เม็ด`
      : `${FIRE_NAME[e.fire]} โอกาส ${e.chance}% ยาไหม้ติดก้นเตา วัตถุดิบเสียหมด`,
  alchemy_xp: (e) => `ฝีมือปรุงยาของเจ้าได้ประสบการณ์ ${e.delta} รวมเป็น ${e.xp}`,
  alchemy_level: (e) => `ฝีมือปรุงยาของเจ้าก้าวเป็นระดับ ${e.level} · ${alchemyLevelName(e.level)}`,
  crafted: (e, c) => `ช่างตี${itemName(c, e.item)}เสร็จ ส่งมอบให้เจ้าทันที`,
  // P4-02
  fight_time_up: (e) => `ครบ ${e.rounds} ตาแล้ว ผู้คุมสั่งหยุดมือ ศึกนี้ไม่มีผู้ชนะ`,
  fight_spared: () => "เจ้าล้มลงกลางลาน แต่ที่นี่ไม่มีใครหามเจ้ากลับเรือน เจ้าลุกขึ้นได้เอง ไม่เสียสิ่งใด",
  contribution: (e) =>
    e.delta >= 0
      ? `แต้มผลงานเพิ่ม ${e.delta} ${CONTRIBUTION_FROM[e.source]} รวม ${e.total}`
      : `แต้มผลงานลด ${-e.delta} ${CONTRIBUTION_FROM[e.source]} เหลือ ${e.total}`,
  sect_exam_stage: (e) =>
    `${EXAM_STAGE_NAME[e.stage]}${e.chance === null ? "" : ` โอกาส ${e.chance}%`} ${e.passed ? "ผ่าน" : "ไม่ผ่าน"}`,
  sect_exam_ended: (e) =>
    e.passed
      ? "ผู้คุมสอบพยักหน้า เจ้าสอบเข้าสำนักสาขาได้"
      : `เจ้าสอบเข้าไม่ผ่าน กลับมาสอบใหม่ได้ในวันที่ ${e.retryDay ?? 0}`,
  // ON-03: rank "none" is leaving a sect; the old wording reads "เป็นยังไม่ใช่ศิษย์".
  sect_rank: (e) => (e.rank === "none" ? "เจ้าไม่ใช่ศิษย์สำนักใดอีกแล้ว" : `บัดนี้เจ้าเป็น${SECT_RANK_NAME[e.rank]}ของสำนักสาขา`),
  sect_neglect: (e) => `เจ้าไม่ได้ทำเวรของสำนักมา ${e.days} วัน ศิษย์พี่ตักเตือนและหักแต้มผลงาน ${e.lost} เหลือ ${e.total}`,
  // ON-03
  sect_token: (e, c) => (e.given ? `เจ้าได้รับ${itemName(c, e.item)} ห้อยติดตัวไว้เป็นเครื่องหมายของศิษย์` : `เจ้าคืน${itemName(c, e.item)}ให้สำนัก`),
  sect_left: (e, c) =>
    e.how === "betrayed" ? `เจ้าทรยศ${sectNameOf(c, e.sect)} หันหลังให้สำนักไปอย่างไร้เกียรติ` : `เจ้ากราบลา${sectNameOf(c, e.sect)}อย่างเปิดเผย`,
  stigma: (e) => (e.delta > 0 ? `ตราบาปติดตัวเจ้าเพิ่ม ${e.delta} รวมเป็น ${e.total}` : `ตราบาปของเจ้าจางลง เหลือ ${e.total}`),
  tournament_started: (e) => `การประลองศิษย์ใหม่เริ่มขึ้น เจ้าต้องชนะ ${e.rounds.length} รอบจึงจะได้ตำแหน่งชนะเลิศ`,
  tournament_round: (e, c) => `รอบที่ ${e.round} เจ้าขึ้นเวทีพบ${monsterName(c, e.foe)}`,
  tournament_round_won: (e, c) => `เจ้าชนะ${monsterName(c, e.foe)}ในรอบที่ ${e.round}`,
  tournament_ended: (e) => `การประลองของเจ้าจบลงที่รอบที่ ${e.round} ได้ตำแหน่ง${TOURNAMENT_RESULT_NAME[e.place]}`,
  // P4-03
  pet_joined: (e, c) => `${petName(c, e.pet)}ยอมติดตามเจ้า นับแต่นี้มันเป็นสัตว์คู่กายของเจ้า`,
  // ON-08: the stable and eggs
  pet_stabled: (e, c) => `${petName(c, e.pet)}เข้ามาอยู่ในคอกของเจ้า รอวันที่เจ้าจะพามันออกท่องยุทธภพ`,
  pet_waiting: (e, c) => `${petName(c, e.pet)}อยากติดตามเจ้า แต่คอกทั้ง ${e.capacity} ช่องเต็มแล้ว เจ้าต้องตัดสินใจว่าจะรับมันไว้หรือปล่อยมันไป`,
  pet_let_go: (e, c) => `เจ้าปล่อย${petName(c, e.pet)}กลับคืนสู่ป่าเขา มันหันมามองครู่หนึ่งก่อนหายลับไป`,
  pet_follows: (e, c) => `${petName(c, e.pet)}ก้าวออกจากคอกมายืนข้างเจ้า นับแต่นี้มันจะออกรบเคียงข้างเจ้า`,
  pet_sold: (e, c) => `เจ้าส่ง${petName(c, e.pet)}ให้เจ้าของใหม่ ได้เงิน ${e.price} อีแปะ`,
  pet_released: (e, c) => `เจ้าเปิดคอกปล่อย${petName(c, e.pet)}ไป ไม่รับสิ่งใดตอบแทน`,
  pet_sulking: (e, c) => `${petName(c, e.pet)}หิวจนน้อยใจ มันจะไม่ยอมออกรบอีกจนกว่าความผูกพันจะกลับถึงระดับ ${e.until}`,
  pet_sulk_over: (e, c) => `${petName(c, e.pet)}หายงอนแล้ว ยอมออกรบเคียงข้างเจ้าอีกครั้ง`,
  egg_laid: (e, c) => `เจ้าวาง${itemName(c, e.egg)}ลงในรังฟัก ห่มฟางไว้ให้อุ่น มันจะฟักในวันที่ ${e.hatchDay}`,
  egg_hatched: (e, c) => `เปลือก${itemName(c, e.egg)}ร้าวออกยามรุ่งสาง ${petName(c, e.pet)}ตัวน้อยคลานออกมาหาเจ้า`,
  egg_found: (e, c) => `ระหว่างสำรวจ เจ้าพบ${itemName(c, e.egg)}ซ่อนอยู่ในซอกเร้น ยังอุ่นอยู่เลย`,
  pet_fed: (e, c) =>
    `เจ้าป้อน${itemName(c, e.item)}ให้${petName(c, e.pet)}${e.liked ? " มันกินอย่างเอร็ดอร่อย" : ""}${e.gained > 0 ? ` ความผูกพันเพิ่ม ${e.gained}` : " มันอิ่มแล้ว ความผูกพันไม่เพิ่ม"}`,
  // What a feeding gave is already in the sentence above; the other sources tell their own.
  pet_bond: (e, c) =>
    e.source === "feed"
      ? ""
      : e.delta > 0
        ? `ความผูกพันกับ${petName(c, e.pet)}เพิ่มขึ้น ${e.delta} เป็น ${e.bond}`
        : `ความผูกพันกับ${petName(c, e.pet)}ลดลง ${-e.delta} เหลือ ${e.bond}`,
  pet_level: (e, c) =>
    e.level > e.from
      ? `${petName(c, e.pet)}ไว้ใจเจ้ามากขึ้น ความผูกพันเป็นระดับ ${e.level} · ${bondLevelName(e.level)}`
      : `${petName(c, e.pet)}ห่างเหินจากเจ้า ความผูกพันตกเหลือระดับ ${e.level} · ${bondLevelName(e.level)}`,
  pet_grown: (e, c) => `${petName(c, e.pet)}เติบใหญ่ขึ้น ไม่ใช่ลูกสัตว์ตัวน้อยอีกต่อไป`,
  // P4-08: what the next +1 still needs; the rise itself is the `stat` line after it.
  train_points: (e) =>
    e.need === null
      ? `${CORE_STAT_NAME[e.stat]}ของเจ้าถึงเพดานของขั้นนี้แล้ว`
      : `แต้มฝึก${CORE_STAT_NAME[e.stat]} +${e.gained} ตอนนี้ ${e.points}/${e.need}`,
  pet_hungry: (e, c) => `${petName(c, e.pet)}ไม่ได้กินมา ${e.days} วัน มันหิวจนไม่ยอมออกรบ ป้อนอาหารให้มันเสียก่อน`,
  pet_sated: (e, c) => `${petName(c, e.pet)}หายหิวแล้ว พร้อมออกรบเคียงข้างเจ้าอีกครั้ง`,
  pet_act: (e, c) => petActLine(e, c),
  pet_hit: (e, c) => `${petName(c, e.pet)}ทำความเสียหาย ${e.damage}`,
  pet_miss: (e, c) => `คู่ต่อสู้หลบ${petName(c, e.pet)}พ้น`,
  pet_block: (e, c) =>
    `${petName(c, e.pet)}รับ${moveName(c, e.move)}แทนเจ้า ${e.absorbed}${e.reflected > 0 ? ` และสะท้อนกลับ ${e.reflected}` : ""}`,
};

/** P4-03: what each kind of companion ability is called. */
export const PET_ABILITY_NAME: Record<PetAbilityKind, string> = {
  strike: "ตีเสริม",
  shield: "รับแทน",
  kindle: "ไฟอุ่น",
};

function petActLine(e: Extract<StepEvent, { type: "pet_act" }>, c: TextCtx): string {
  const name = petName(c, e.pet);
  switch (e.ability) {
    case "strike":
      return `${name}กระโจนเข้างับคู่ต่อสู้`;
    case "shield":
      return `${name}หดตัวตั้งกระดอง เตรียมรับแรงโจมตีแทนเจ้าส่วนหนึ่ง`;
    case "kindle":
      return `${name}กางปีกส่งไออุ่นให้เจ้า แล้วพ่นไฟใส่คู่ต่อสู้`;
  }
}

/**
 * P4-03: the fight log's line for the beast's own events; null for any other
 * event. The temporary battle log uses it (P4-04 draws the beast itself).
 */
export function petFightLine(e: StepEvent, c: TextCtx): string | null {
  switch (e.type) {
    case "pet_act":
    case "pet_hit":
    case "pet_miss":
    case "pet_block":
      return EVENT_TEXT[e.type](e as never, c);
    default:
      return null;
  }
}


/** The first line of the story of an action, before what happened. null: the events say it all. */
export const ACTION_LEAD: { [K in ActionType]: string | null } = {
  travel: null,
  // ON-09: the events say it all (the road's line, the inn's line)
  journey: null,
  inn_rest: null,
  work: "เจ้ารับงานจากผู้เฒ่าประจำหมู่บ้าน",
  meditate: "เจ้านั่งสงบจิต รวบรวมลมปราณ",
  sleep: "เจ้าล้มตัวลงนอนจนฟ้าสาง",
  buy: "เจ้าตกลงซื้อของจากพ่อค้า",
  sell: "เจ้าขายของให้พ่อค้า",
  upgrade_home: "เจ้าลงมือซ่อมแซมเรือนพัก",
  equip: null,
  unequip: null,
  hunt: "เจ้าออกล่าในป่าหมอก",
  challenge: "เจ้าท้าสู้จ่าฝูง",
  hunt_streak: "เจ้าออกล่าต่อเนื่อง",
  fight: null,
  set_skill: null,
  set_belt: null,
  buy_news: "เจ้าซื้อข่าวอสูรจากหอสุรา",
  use_hunter_notes: "เจ้าเปิดอ่านบันทึกนักล่า",
  use_item: null,
  // P3-01
  choose: null,
  talk: "เจ้าเดินพูดคุยกับผู้คนในลานหมู่บ้าน",
  rumors: "เจ้านั่งฟังข่าวลือในหอสุรา",
  explore: "เจ้าออกสำรวจป่าหมอก",
  // P3-02
  breakthrough: null,
  // P4-01
  learn_recipe: "เจ้าขอเรียนสูตรยาจากหมอยาเฒ่า",
  brew: "เจ้าก่อไฟใต้เตา ใส่วัตถุดิบทีละอย่าง",
  craft: "เจ้านำวัตถุดิบไปให้ช่างที่ตลาด",
  // P4-02
  sect_exam: "เจ้ายืนเข้าแถวรอสอบเข้าสำนักสาขา",
  sect_promote: "เจ้าขอเข้าพบเจ้าสำนักสาขาเพื่อเลื่อนขั้น",
  sect_offer: "เจ้านำของไปส่งให้สำนัก",
  sect_duty: "เจ้ากวาดลาน หาบน้ำ และเฝ้ายามตามเวรของสำนัก",
  sect_exchange: "เจ้านำแต้มผลงานไปแลกที่หอเก็บของสำนัก",
  sect_train: "เจ้านั่งฝึกในห้องฝึกของสำนัก",
  sect_breakthrough: "เจ้าขอใช้ห้องฝึกของสำนักเพื่อทะลวงขั้น",
  tournament_enter: "เจ้าลงชื่อเข้าประลองศิษย์ใหม่",
  tournament_next: "เจ้าขึ้นเวทีรอบถัดไป",
  sect_leave: null,
  sect_betray: null,
  // P4-03
  feed_pet: null,
  // ON-08
  pet_follow: null,
  pet_sell: "เจ้าพาสัตว์ในคอกมาเสนอขายที่ตลาด",
  pet_release: null,
  pet_arrival: null,
  egg_incubate: null,
  // P4-08
  train_stat: "เจ้าตั้งใจฝึกฝนตนเองอย่างหนัก",
};

/** The same for the tester's group, which only a page opened with ?dev=1 can do. */
export const TESTER_LEAD: { [K in TesterActionType]: string } = {
  tester_add_coins: "ผู้ทดสอบเพิ่มอีแปะให้เจ้า",
  tester_set_realm: "ผู้ทดสอบปรับขั้นพลังของเจ้า",
  tester_give_item: "ผู้ทดสอบมอบของให้เจ้า",
  tester_next_day: "ผู้ทดสอบข้ามไปยังวันถัดไป",
  tester_learn_skill: "ผู้ทดสอบสอนวิชาให้เจ้า",
  tester_start_fight: "ผู้ทดสอบเรียกคู่ต่อสู้มาประลองกับเจ้า",
  tester_trigger_event: "ผู้ทดสอบเรียกเหตุการณ์ขึ้นมา",
  tester_set_flag: "ผู้ทดสอบตั้งธงเรื่อง",
  tester_clear_flag: "ผู้ทดสอบล้างธงเรื่อง",
  tester_set_relation: "ผู้ทดสอบปรับความสัมพันธ์",
  tester_set_breakthrough_fails: "ผู้ทดสอบตั้งจำนวนครั้งที่ทะลวงล้มเหลว",
  tester_set_foundation: "ผู้ทดสอบตั้งคุณภาพฐาน",
};

/**
 * One sentence for a skill just learned: where the engine put it (the slot of the
 * `loadout_set` that followed), or that the slots were full and where to arrange them.
 */
export function skillLearnedLine(name: string, slot: number | null): string {
  return slot === null
    ? `เจ้าเรียนรู้${name} แต่ช่องวิชาเต็มหมดแล้ว ไปจัดวิชาได้ที่หน้าตัวละคร`
    : `เจ้าเรียนรู้${name} และตั้งไว้ในช่องวิชาที่ ${slot + 1} ให้เลย`;
}

/** The slot the engine put a skill that was just learned in (the `loadout_set` after its `skill_learned`), or null when none was free. */
export function slotOfLearned(events: readonly StepEvent[], skill: string): number | null {
  const at = events.findIndex((e) => e.type === "skill_learned" && e.skill === skill);
  for (let i = at + 1; at >= 0 && i < events.length; i++) {
    const e = events[i];
    if (e?.type === "loadout_set" && e.skill === skill) return e.slot;
  }
  return null;
}

/** The lines that tell the player what an action did. */
export function narrate(action: Action, events: readonly StepEvent[], c: TextCtx): string[] {
  const lines: string[] = [];
  const lead = action.type.startsWith("tester_")
    ? TESTER_LEAD[action.type as TesterActionType]
    : ACTION_LEAD[action.type as ActionType];
  if (lead !== null) lines.push(lead);
  // A skill learned and put in a slot by the engine is one sentence, not two.
  const merged = new Set<string>();
  for (const e of events) {
    if (e.type === "skill_learned") merged.add(e.skill);
  }
  for (const e of events) {
    if (e.type === "skill_learned") {
      lines.push(skillLearnedLine(skillName(c, e.skill), slotOfLearned(events, e.skill)));
      continue;
    }
    if (e.type === "loadout_set" && e.skill !== null && merged.has(e.skill)) continue;
    const line = (EVENT_TEXT[e.type] as (e: StepEvent, c: TextCtx) => string)(e, c);
    if (line !== "") lines.push(line);
  }
  return lines.map((l) => W(c, l));
}

// ---------------------------------------------------------------------------
// Saves

export const SAVE_PROBLEM_TEXT: Record<LoadErrorCode | "read_failed", string> = {
  corrupt: "ไฟล์เซฟชำรุด อ่านไม่ออก",
  invalid_shape: "ข้อมูลในเซฟไม่ถูกต้อง",
  too_new: "เซฟนี้มาจากเกมรุ่นใหม่กว่า เปิดไม่ได้",
  read_failed: "เปิดที่เก็บเซฟของเครื่องนี้ไม่ได้",
};

// ---------------------------------------------------------------------------
// Opening lines

export const OPENING_LINE = "ฟ้าเพิ่งสาง เจ้าตื่นขึ้นในเรือนพักที่เงียบสงบ";
export const RESUME_LINE = "เจ้ากลับมาสู่เส้นทางที่ทิ้งไว้";

// ---------------------------------------------------------------------------
// The screens of P1-03: market, bag detail, house upgrade, new day, tester

/** Used by the bag sheet and the market to name the change a piece of equipment makes. */
export const STAT_DIFF_NAME = {
  maxHp: "เลือดสูงสุด",
  maxCastingQi: "ลมปราณสูงสุด",
  atk: COMBAT_STAT_NAME.atk,
  def: COMBAT_STAT_NAME.def,
  spd: COMBAT_STAT_NAME.spd,
  ...CORE_STAT_NAME,
} as const;

export const MARKET_TEXT = {
  title: "ตลาด",
  tabBuy: "ซื้อ",
  tabSell: "ขาย",
  coinsLabel: "อีแปะของเจ้า",
  hint: "แตะปุ่มข้างของเพื่อซื้อหรือขาย ของขายคืนได้เพียงครึ่งราคา",
  buy: "ซื้อ",
  sell: "ขาย",
  sellAll: (n: number) => `ขายทั้ง ${n}`,
  price: (n: number) => `${n} อีแปะ`,
  sellFor: (n: number) => `ได้ ${n} อีแปะ`,
  noBuy: "วันนี้ตลาดไม่มีของขาย",
  noSell: "เจ้าไม่มีของให้ขายเลย",
  held: (n: number) => `มีอยู่ ${n}`,
  worn: "สวมอยู่",
  confirmBuyTitle: (name: string, price: number) => `ซื้อ${name} ในราคา ${price} อีแปะ?`,
  confirmBuyBody: (coins: number) =>
    `ราคานี้เป็นครึ่งหนึ่งหรือมากกว่าของอีแปะที่เจ้ามี (${coins}) และของขายคืนได้เพียงครึ่งราคา`,
  confirmYes: "ซื้อเลย",
  confirmNo: "ยังก่อน",
} as const;

export const BAG_TEXT = {
  title: "สัมภาระ",
  tapHint: "แตะของเพื่อดูรายละเอียด",
  close: "ปิด",
  wear: "สวม",
  takeOff: "ถอด",
  wearInstead: (name: string) => `สวมแทน${name}`,
  confirmWear: "ยืนยันสวม",
  cancel: "ยกเลิก",
  held: (n: number) => `ถืออยู่ ${n} ชิ้น`,
  wornIn: (slot: string) => `สวมอยู่ที่ช่อง${slot}`,
  slotLabel: (slot: string) => `ช่อง${slot}`,
  effectsNow: "ผลของชิ้นนี้",
  ifWorn: "ถ้าสวมชิ้นนี้",
  ifWornInstead: (name: string) => `ถ้าสวมแทน${name}`,
  ifTakenOff: "ถ้าถอดออก",
  noChange: "ค่าพลังไม่เปลี่ยน",
  marketBuys: (n: number) => `ตลาดรับซื้อชิ้นละ ${n} อีแปะ`,
  marketRefuses: "ตลาดไม่รับซื้อของชิ้นนี้",
  notWearable: "ของชิ้นนี้สวมใส่ไม่ได้",
} as const;

export const UPGRADE_TEXT = {
  title: "อัปเกรดเรือน",
  now: "ปัจจุบัน",
  next: "ระดับถัดไป",
  level: (n: number) => `ระดับ ${n}`,
  qiPerSlot: "ปราณสะสมต่อยาม",
  storage: "ช่องคลัง",
  herbPlots: "แปลงสมุนไพร",
  furnace: "เตาปรุงยา",
  have: "มี",
  none: "ไม่มี",
  slots: (n: number) => `${n} ช่อง`,
  plots: (n: number) => `${n} แปลง`,
  price: (n: number) => `ราคา ${n} อีแปะ`,
  button: (n: number) => `อัปเกรด ${n} อีแปะ`,
  confirmTitle: (name: string, price: number) => `จ่าย ${price} อีแปะ ต่อเติมเรือนเป็น${name}?`,
  confirmBody: "เมื่อต่อเติมแล้วย้อนคืนเงินไม่ได้",
  confirmYes: "ต่อเติมเลย",
  confirmNo: "ยังก่อน",
  maxed: "เรือนของเจ้าสร้างครบทุกขั้นแล้ว ไม่มีที่ให้ต่อเติมอีก",
  laterNote: "แปลงสมุนไพรและเตาปรุงยา เจ้าจะได้ใช้ในภายหลัง",
} as const;

export const DAY_SHEET_TEXT = {
  heading: (day: number) => `วันที่ ${day}`,
  sub: "ฟ้าสางอีกครั้ง เจ้าตื่นขึ้นพร้อมเลือดและลมปราณที่เต็มเปี่ยม",
  summaryTitle: "สรุปวันที่ผ่านมา",
  coins: (delta: number) => `อีแปะ ${delta > 0 ? "+" : ""}${delta}`,
  qi: (gained: number) => `ปราณสะสม ${gained > 0 ? "+" : ""}${gained}`,
  unknown: "สรุปวันที่ผ่านมาไม่ได้",
  tap: "แตะที่ใดก็ได้เพื่อไปต่อ",
} as const;

export const DAY_OVER_TEXT = {
  title: "สิ้นวันแล้ว",
  body: "ฟ้ามืดสนิท เจ้าทำสิ่งใดต่อไม่ได้อีกในวันนี้ ควรกลับไปนอนพักที่เรือน",
  goHome: "กลับเรือนพัก",
  sleep: "นอนพัก",
} as const;

export const TESTER_TEXT = {
  navLabel: "ทดสอบ",
  badge: "ทดสอบ",
  badgeTitle: "เกมนี้เคยใช้แผงผู้ทดสอบ",
  title: "แผงผู้ทดสอบ",
  back: "กลับ",
  intro: "ใช้ตรวจเฟสด้วยมือ ทุกอย่างผ่านเอนจิน และเกมนี้จะถูกทำเครื่องหมายถาวร",
  coinsTitle: "เพิ่มอีแปะ",
  coinsAdd: (n: number) => `+${n}`,
  realmTitle: "ตั้งขั้นพลัง",
  realmNow: (order: number, name: string) => `ตอนนี้ลำดับ ${order} · ${name}`,
  itemTitle: "ให้ของตามรหัส",
  itemCode: "รหัสของ",
  itemQty: "จำนวน",
  itemGive: "ให้ของ",
  itemQuick: "ทางลัด",
  itemKnown: (name: string) => `รู้จัก: ${name}`,
  itemUnknown: "ไม่พบรหัสนี้ในข้อมูลเกม",
  dayTitle: "วัน",
  nextDay: "ข้ามไปวันถัดไป",
  eraseTitle: "ล้างเซฟ",
  erase: "ล้างเซฟทั้งหมด",
  eraseConfirm: "ล้างเซฟแล้วกลับหน้าชื่อเกม?",
  eraseBody: "เซฟของเกมนี้จะหายไปถาวร",
  eraseYes: "ล้างเลย",
  eraseNo: "ยังก่อน",
  lastResult: "ผลล่าสุด",
  nothingYet: "ยังไม่ได้ทำอะไร",
} as const;

// ---------------------------------------------------------------------------
// P2-03: the fight screen, the hunting screen, the loadout

export const HUNT_TITLE = "ล่าอสูร";

export const ELEMENT_NAME: Record<ElementName, string> = {
  metal: "ทอง",
  wood: "ไม้",
  earth: "ดิน",
  water: "น้ำ",
  fire: "ไฟ",
  none: "ไร้ธาตุ",
};

/** The tag beside an opponent's name; a plain beast has none. */
export const TIER_TAG: Record<Data["monsters"][number]["tier"], string | null> = {
  normal: null,
  elite: "จ่าฝูง",
  king: "ราชาอสูร",
  boss: "ผู้พิทักษ์",
};

/** A group of opponents, for an unlock line ("ชนะอสูรชั้นนอก ..."). */
const TIER_GROUP: Record<Data["monsters"][number]["tier"], string> = {
  normal: "อสูร",
  elite: "จ่าฝูง",
  king: "ราชาอสูร",
  boss: "ผู้พิทักษ์",
};

/** What a depth's lock says: the unmet kill count with how far the player is, then any other unmet part. */
export function depthLockText(unmet: Condition, progress: number | null, c: TextCtx): string {
  const parts: string[] = [];
  const d = unmet.defeat;
  if (d) {
    const group = `${TIER_GROUP[d.tier ?? "normal"]}${d.depth === undefined ? "" : depthName(c, d.location, d.depth)}`;
    const need = d.distinct ?? d.count ?? 0;
    const have = progress === null ? "" : ` · ชนะแล้ว ${progress} จาก ${need}`;
    parts.push(d.distinct !== undefined ? `ชนะ${group}ให้ครบ ${need} ชนิด${have}` : `ชนะ${group}ให้ได้ ${need} ตัว${have}`);
  }
  const rest = { ...unmet };
  delete rest.defeat;
  if (Object.keys(rest).length > 0) parts.push(describeCondition(rest, c));
  return parts.join(" และ");
}

/** The four steps of knowing an opponent, level 0 to 3. One set of words for the whole game. */
export const KNOWLEDGE_NAME = ["เคยเห็น", "รู้จัก", "รู้ทาง", "รู้แจ้ง"] as const;
export const knowledgeName = (level: number): string => KNOWLEDGE_NAME[Math.max(0, Math.min(3, level))] ?? KNOWLEDGE_NAME[0];

export const BATTLE_TEXT = {
  round: (n: number) => `ตาที่ ${n}`,
  knowledge: (n: number) => `ความรู้: ${knowledgeName(n)}`,
  arena: "สนามประลอง",
  unknown: "???",
  unknownHp: "??? / ???",
  hpLabel: "เลือด",
  qiLabel: "ลมปราณ",
  hp: (a: number, b: number) => `${a} / ${b}`,
  hpMeter: (a: number, b: number) => `เลือด ${a} / ${b}`,
  qiMeter: (a: number, b: number) => `ลมปราณ ${a} / ${b}`,
  foeHpAria: (percent: number) => `เลือดของคู่ต่อสู้เหลือ ${percent} ส่วนร้อย`,
  element: (name: string) => `ธาตุ${name}`,
  statusChip: (name: string, turns: number) => `${name} อีก ${turns} ตา`,
  /** The word beside a chip's icon while it pops: a status put on just now. */
  statusNew: (name: string) => `ติด${name}!`,
  modNew: (name: string, up: boolean) => `${name}${up ? "เพิ่ม" : "ลด"}!`,
  /** The seal struck on the stage when the opponent falls. */
  victory: "ชนะ",
  modChip: (name: string, up: boolean, turns: number) => `${name}${up ? "เพิ่ม" : "ลด"} อีก ${turns} ตา`,
  more: (n: number) => `+${n}`,
  logTitle: "บันทึกการต่อสู้",
  logHint: "แตะเพื่อดูย้อนหลัง",
  logEmpty: "ศึกเพิ่งเริ่มต้น",
  skip: "ข้ามไปจบตานี้",
  logResumed: "เจ้ากลับมาสู่ศึกที่ค้างไว้",
  close: "ปิด",
  slotEmpty: "ช่องว่าง",
  slotEmptyHint: "ช่องนี้ยังว่าง จัดวิชาลงช่องได้ที่หน้าจัดวิชาและยา ก่อนจะออกล่า",
  interruptTag: "ขัดจังหวะ",
  cost: (n: number) => `ลมปราณ ${n}`,
  noCost: "ไม่ใช้ลมปราณ",
  cardAria: (name: string, cost: number) => `${name} ใช้ลมปราณ ${cost}`,
  // P3-09: the card shows the multiplier it really hits with.
  multChangedAria: (down: boolean, now: string, base: string) => ` แรง ${now} ${down ? "ถูกลดจาก" : "เพิ่มจาก"} ${base}`,
  multWas: (base: string) => `ปกติ ${base}`,
  dockIdle: "แตะการ์ดเพื่อดูคำอธิบาย แตะซ้ำเพื่อใช้",
  dockGather: "เลือกทางรับมือ แตะการ์ดขัดจังหวะ ตั้งรับ หรือหลบ",
  dockBusy: "กำลังต่อสู้ แตะที่ใดก็ได้เพื่อข้ามไปให้จบตา",
  confirm: "ใช้วิชานี้",
  oneTap: "แตะครั้งเดียวใช้เลย",
  oneTapLong: "แตะการ์ดครั้งเดียวใช้เลยในการต่อสู้ (ไม่ต้องกดยืนยัน)",
  qiNow: (have: number) => `มีลมปราณ ${have}`,
  handLabel: "วิชาในมือ",
  commandsLabel: "คำสั่งพื้นฐาน",
  commands: { attack: "โจมตี", guard: "ตั้งรับ", dodge: "หลบ", item: "ใช้ยา", run: "หนี" },
  percent: (n: number) => `${n}%`,
  attackNote: "โจมตีด้วยมือหรืออาวุธ ไม่ใช้ลมปราณ",
  beltTitle: "ยาที่เข็มขัด",
  beltPick: "แตะยาที่จะกิน",
  beltNone: "เข็มขัดของเจ้าไม่มียา จัดยาลงเข็มขัดได้ที่หน้าจัดวิชาและยา",
  beltEmpty: "ช่องว่าง",
  beltQty: (n: number) => `มี ${n}`,
  beltStolen: "ถูกฉกไป",
  beltNoneLeft: "หมดแล้ว",
  banner: {
    hits: (n: number) => `ตี ${n} ครั้ง`,
    next: "ตาหน้า",
    later: "ยังรวมพลังอยู่",
    options: "ขัดจังหวะ ตั้งรับ หรือหลบ",
    noCard: "เจ้าไม่มีวิชาขัดจังหวะ ทางที่เหลือคือตั้งรับหรือหลบ",
    noQi: "ลมปราณไม่พอจะขัดจังหวะ ทางที่เหลือคือตั้งรับหรือหลบ",
    cannot: "ขัดจังหวะไม่ได้ ตั้งรับหรือหลบเท่านั้น",
    skillGather: "กำลังรวมพลัง",
    copied: (name: string) => `มันจำ${name}ของเจ้าไว้`,
    copyFailed: "มันลอกวิชาพลาด",
    copyFailedSub: "ตาหน้ามันเสียตาไปเปล่า ๆ",
  },
} as const;

/** The three short words of advice a new hand gets once, in the voice of someone who has walked the forest. */
export const TIP_TEXT = {
  understood: "เข้าใจแล้ว",
  fight: {
    title: "ก่อนลงมือ",
    lines: [
      "การ์ดแต่ละใบคือวิชาของเจ้า ใช้ลมปราณตามเลขที่มุมการ์ด",
      "ปุ่มแถวล่างเป็นคำสั่งพื้นฐาน ใช้ได้โดยไม่เปลืองลมปราณ",
      "เลือดและลมปราณไม่ฟื้นเองระหว่างออกล่า ใช้ให้รอบคอบ",
    ],
  },
  ultimate: {
    title: "มันกำลังรวมพลังท่าไม้ตาย",
    interrupt: {
      name: "ขัดจังหวะ",
      has: "ใช้การ์ดที่มีป้ายแดง \"ขัดจังหวะ\" ตีให้แรงพอ ท่าของมันจะถูกยกเลิกทั้งท่า",
      none: "วิชาที่ขัดจังหวะได้มีอยู่ในยุทธภพ แต่เจ้ายังไม่มีติดมือ ตาที่รวมพลังนี้เหลือสองทางข้างล่าง",
    },
    guard: { name: "ตั้งรับ", text: "รับแรงปะทะไว้ได้ส่วนใหญ่ แต่ยังเจ็บอยู่บ้าง" },
    dodge: { name: "หลบ", text: "เสี่ยงอยู่ แต่ถ้าพ้น ท่านั้นจะไม่โดนตัวเจ้าเลย" },
  },
} as const;

export const ENDED_LINE: Record<ReportKind, string> = {
  won: "เจ้าชนะศึกนี้ ของที่ได้ยังอยู่ในสัมภาระ",
  lost: "เจ้าตื่นขึ้นที่เรือนพัก ยามที่เหลือของวันหมดไปแล้ว",
  spared: "เจ้าลุกขึ้นกลางลาน ไม่มีใครหามเจ้ากลับ และเจ้าไม่เสียสิ่งใด",
  time_up: "ครบจำนวนตา ผู้คุมสั่งหยุดมือ",
  fled: "เจ้าถอยออกจากศึกอย่างปลอดภัย",
  foe_fled: "คู่ต่อสู้หนีไปได้ ศึกจบลง",
  streak: "เจ้าล่าต่อเนื่องจบลงแล้ว",
};

const REVEAL_BY_LEVEL = ["", "รู้ธาตุ เลือด และนิสัย", "รู้วิชาและท่าไม้ตายทั้งหมด", "รู้จุดอ่อนและของที่ตก"] as const;

export const REPORT_TEXT = {
  won: { title: "ชนะแล้ว!", sub: (foe: string) => `เจ้าปราบ${foe}ได้` },
  items: "ของที่ได้",
  noItems: "ครั้งนี้ไม่มีของตกไว้ให้",
  coins: (n: number) => `อีแปะ +${n}`,
  qi: (n: number) => `ปราณสะสม +${n}`,
  gain: "ที่ได้จากศึกนี้",
  knowledgeTitle: "ความรู้ที่เปิดเพิ่ม",
  knowledge: (name: string, level: number) => `${name} ${knowledgeName(level)}: ${REVEAL_BY_LEVEL[level] ?? ""}`.trim(),
  knowledgeOpen: "แตะเพื่อเปิดตำรา",
  lootLost: "สัมภาระเต็ม ต้องทิ้งไว้",
  qty: (n: number) => `× ${n}`,
  safeLine: "ของที่ได้ปลอดภัยเมื่อเจ้าเดินออกจากป่า ถ้าแพ้ก่อนนั้นจะเสียของรอบนี้ไป",
  atRisk: {
    title: "ของที่ยังไม่ปลอดภัย",
    line: "ต้องเดินออกจากป่าของเหล่านี้จึงเป็นของเจ้าแน่ ถ้าล้มก่อนนั้น ของจะถูกริบไป",
  },
  leaveForestNote: "เก็บของให้ปลอดภัย",
  huntAgain: "ล่าต่อ",
  backToHunt: "กลับหน้าออกล่า",
  leaveForest: "ออกจากป่า",
  back: "กลับ",
  home: "กลับหน้าหลัก",
  lost: {
    title: "พ่ายแพ้",
    body: "เจ้าสิ้นสติกลางศึก ชาวบ้านหามเจ้ากลับเรือนพัก",
    coins: (n: number) => `อีแปะที่เสียไป ${n}`,
    items: "ของจากการล่ารอบนั้นที่เสียไป",
    nothing: "เจ้าไม่เสียของใดเลย",
    dayOver: "ยามที่เหลือของวันนี้หมดไปแล้ว เลือดเจ้าเหลือเพียงเศษเสี้ยว",
    way: "อย่าเพิ่งท้อ ตำราอสูรกับข่าวจากเถ้าแก่ที่หอสุราบอกทางชนะมันได้ ลองเปิดดูก่อนออกล่าอีกรอบ",
    button: "ฟื้นที่เรือนพัก",
  },
  fled: { title: "ถอยออกมาได้", body: "เจ้าหนีพ้นและไม่เสียสิ่งใด" },
  foeFled: { title: "คู่ต่อสู้หนีไป", body: "มันเผ่นหนีไปเสียก่อน ศึกจบลงโดยไม่มีผู้แพ้" },
  streak: {
    title: "ล่าต่อเนื่องจบแล้ว",
    rounds: (fought: number, won: number) => `สู้ ${fought} รอบ ชนะ ${won} รอบ`,
    hpLost: (n: number) => `เสียเลือดรวม ${n}`,
    used: "ยาที่ใช้ไป",
    lostLine: "เจ้าล้มลงกลางทางและถูกหามกลับเรือนพัก",
    button: "รับทราบ",
  },
} as const;

export const HUNT_TEXT = {
  title: HUNT_TITLE,
  yourState: "สภาพของเจ้า",
  hpNow: (hp: number, maxHp: number, qi: number, maxQi: number) => `เลือด ${hp}/${maxHp} · ลมปราณ ${qi}/${maxQi}`,
  lowHp: "เลือดเจ้าเหลือน้อยกว่าหนึ่งในสาม ควรพักหรือกินยาก่อนออกล่า เลือดไม่ฟื้นระหว่างการต่อสู้",
  lowHpTitle: "เลือดเจ้าเหลือน้อยนัก ยังจะไปหรือ?",
  lowHpBody: "เลือดไม่ฟื้นระหว่างการต่อสู้ ถ้าแพ้ เจ้าจะเสียอีแปะและของที่ได้ในรอบนั้น",
  lowHpYes: "ไปต่อ",
  lowHpNo: "ยังก่อน",
  safe: "ของที่ได้จากการล่าจะปลอดภัยเมื่อเจ้าเดินออกจากป่า ถ้าแพ้ก่อนออกจากป่า ของรอบนั้นจะหายไป",
  atRiskTitle: "ของที่ยังไม่ปลอดภัย",
  atRiskLine: "ของเหล่านี้ได้มาจากรอบนี้ ต้องเดินออกจากป่าจึงจะปลอดภัย ถ้าแพ้ก่อนนั้นจะถูกริบ",
  streakLocked: (wins: number, need: number) => `ชนะแล้ว ${wins} จาก ${need} ครั้ง`,
  depths: "ชั้นของป่า",
  hunt: "ออกล่า",
  locked: "ยังล็อก",
  elites: "จ่าฝูงประจำชั้น",
  challenge: "ท้าสู้",
  streaks: "ล่าต่อเนื่อง",
  streakIntro: (min: number, max: number) => `อสูรที่เจ้าชนะครบแล้ว สู้ ${min} ถึง ${max} รอบติดกันผลสรุปให้ทันที`,
  streakGo: "ล่าต่อเนื่อง",
  streakWins: (n: number) => `ชนะแล้ว ${n} ครั้ง`,
  streakNone: "ยังไม่มีอสูรที่ชนะครบเกณฑ์ ชนะอสูรตัวเดิมให้ครบก่อน",
  loadout: "จัดวิชาและยา",
  loadoutNote: "ก่อนออกล่า",
  skillsNow: "วิชาที่ตั้งไว้",
  nothing: "ยังไม่มีอะไรให้ท้าที่นี่",
} as const;

export const LOADOUT_TEXT = {
  title: "จัดวิชาและยา",
  back: "กลับ",
  skills: "วิชา 4 ช่อง",
  learned: "วิชาที่เรียนแล้ว",
  belt: "เข็มขัดยา 4 ช่อง",
  beltable: "ยาในสัมภาระ",
  hintIdle: "แตะช่องหรือวิชา แล้วแตะอีกฝั่งเพื่อจัดลง",
  hintSlot: (n: number) => `เลือกช่องที่ ${n} แล้ว แตะวิชาที่จะใส่`,
  hintSkill: (name: string) => `เลือก${name}แล้ว แตะช่องที่จะวางลง`,
  hintBeltSlot: (n: number) => `เลือกช่องเข็มขัดที่ ${n} แล้ว แตะยาที่จะเหน็บ`,
  hintBeltItem: (name: string) => `เลือก${name}แล้ว แตะช่องเข็มขัดที่จะเหน็บ`,
  slotNo: (n: number) => `ช่อง ${n}`,
  empty: "ว่าง",
  takeOut: "ถอดออกจากช่อง",
  inSlot: (n: number) => `อยู่ช่อง ${n}`,
  noSkills: "เจ้ายังไม่ได้เรียนวิชาใด",
  noPills: "ในสัมภาระยังไม่มียาที่เหน็บเข็มขัดได้",
  qty: (n: number) => `× ${n}`,
  fightNote: "วิชาที่ตั้งไว้คือการ์ดในมือตอนต่อสู้ ลมปราณหมดแล้วใช้ไม่ได้",
  tipsAgain: "ดูคำแนะนำการต่อสู้อีกครั้ง",
  tipsAgainDone: "ได้ ศึกหน้าเจ้าจะได้ฟังคำแนะนำอีกคราว",
} as const;

export const BAG_USE_TEXT = {
  use: "กินยานี้",
  noEffect: "ใช้ตอนนี้ไม่เกิดผล",
} as const;

/** The tester's event tools (P3-01). Codes are shown on purpose: this panel is for testers. */
export const TESTER_EVENT_TEXT = {
  eventTitle: "เรียกเหตุการณ์",
  eventPick: "เลือกเหตุการณ์",
  eventNone: "ข้อมูลเกมยังไม่มีเหตุการณ์",
  trigger: "เรียกเลย",
  flagTitle: "ธงเรื่อง",
  flagCode: "รหัสธง",
  flagSet: "ตั้งธง",
  flagClear: "ล้างธง",
  flagNow: (flags: string) => (flags === "" ? "ยังไม่มีธงใด" : `ธงที่ตั้งอยู่: ${flags}`),
  relationTitle: "ความสัมพันธ์",
  relationPick: "เลือกตัวละคร",
  relationValue: "ค่า",
  relationSet: "ตั้งค่า",
} as const;

export const TESTER_FIGHT_TEXT = {
  teachTitle: "สอนวิชา",
  teachPick: "เลือกวิชา",
  teach: "สอน",
  learned: "เรียนแล้ว",
  fightTitle: "เริ่มการต่อสู้",
  fightPick: "เลือกคู่ต่อสู้",
  fight: "เริ่มสู้",
} as const;

// ---------------------------------------------------------------------------
// P2-04: the bestiary and the news at the inn

type Ultimate = NonNullable<MonsterCard["ultimates"]>[number];

/** What each level shows, as the thing learned ("know ..."). */
const REVEAL_NOUN = ["", "ธาตุ เลือด และจุดเด่นของมัน", "สกิลและท่าไม้ตายของมัน", "จุดอ่อนพิเศษและของที่มันทิ้งไว้"] as const;

/** What a piece of news says it is about, in the words a seller of news would use. */
const NEWS_KIND = ["", "ข่าวธรรมดา", "ข่าวลึก"] as const;
const NEWS_GIVES = ["", "ธาตุ เลือด และจุดเด่น", "สกิลทั้งหมดและท่าไม้ตาย"] as const;

const pct = (v: number): string => `${Math.round(v * 100)}`;
const mult = (v: number): string => `${Math.round(v * 100) / 100}`;

export const BESTIARY_TEXT = {
  navLabel: "ตำรา",
  title: "ตำราอสูร",
  back: "กลับ",
  open: (name: string) => `เปิดหน้าของ${name}ในตำรา`,
  // the list
  summary: (met: number, mastered: number) => `พบแล้ว ${met} ชนิด รู้แจ้ง ${mastered} ชนิด`,
  normalTier: "อสูรธรรมดา",
  filterLabel: "คัดตามชั้น",
  filters: { all: "ทั้งหมด", normal: "ธรรมดา", strong: "จ่าฝูงขึ้นไป" },
  filterEmpty: "ในหมวดนี้เจ้ายังไม่เคยพบตัวใด",
  emptyTitle: "ตำรายังว่างเปล่า",
  emptyBody: "เจ้ายังไม่เคยเผชิญหน้าอสูรตัวใด ออกไปป่าหมอกสักครั้ง หรือซื้อข่าวจากหอสุรา แล้วตำรานี้จะเริ่มมีหน้าแรก",
  barLabel: (level: number) => `ความรู้ ${knowledgeName(level)} ${level} จาก 3 ขั้น`,
  // one page
  pageLabel: "หน้าของอสูร",
  record: (wins: number, fights: number) => `ชนะ ${wins} ครั้ง · สู้ ${fights} ครั้ง`,
  element: (name: string) => `ธาตุ${name}`,
  levelNow: (level: number) => `ความรู้ขั้น ${level}: ${knowledgeName(level)}`,
  unmetLine: "เจ้ายังไม่เคยสู้กับมัน สู้ครั้งแรกแล้วตำราจะเริ่มจดเรื่องของมัน",
  nextWins: (left: number, level: number) => `ชนะอีก ${left} ครั้งจะรู้${REVEAL_NOUN[level] ?? ""}`,
  nextFights: (left: number, level: number) => `สู้อีก ${left} ครั้ง ชนะหรือแพ้ก็นับ จะรู้${REVEAL_NOUN[level] ?? ""}`,
  complete: "เจ้ารู้จักมันถึงแก่นแล้ว ไม่มีสิ่งใดในหน้านี้ที่ยังปิดอยู่",
  /** The way to know more, when what the page shows came from news and the player has not yet won against it. */
  nextAfterNews: (left: number, level: number) => `ข่าวที่ซื้อพาเจ้ามาถึงขั้นนี้แล้ว ชนะอีก ${left} ครั้งจะรู้${REVEAL_NOUN[level] ?? ""}`,
  nextAfterNewsFights: (left: number, level: number) => `ข่าวที่ซื้อพาเจ้ามาถึงขั้นนี้แล้ว สู้อีก ${left} ครั้ง ชนะหรือแพ้ก็นับ จะรู้${REVEAL_NOUN[level] ?? ""}`,
  basics: "พื้นฐาน",
  moves: "กระบวนท่า",
  secrets: "ความลับ",
  drops: "ของที่ตก",
  sealedWhat: {
    basics: "ธาตุ เลือด และจุดเด่น",
    moves: "สกิลและท่าไม้ตาย",
    secrets: "จุดอ่อนพิเศษ",
    drops: "ของที่ตกพร้อมโอกาส",
  },
  sealed: (what: string, level: number) => `${what} — ความรู้ระดับ ${level} (${knowledgeName(level)})`,
  unknown: "???",
  hp: (n: number) => `เลือด ${n}`,
  traits: "จุดเด่น",
  skills: "สกิล",
  noSkills: "มันไม่มีสกิลพิเศษ",
  ultimates: "ท่าไม้ตาย",
  noUltimates: "มันไม่มีท่าไม้ตาย",
  hits: (n: number) => `ตี ${n} ครั้ง`,
  multEach: (v: number) => `ครั้งละ ${mult(v)} เท่าของแรงโจมตี`,
  multNone: "ท่านี้ไม่ได้ทำร้ายตรง ๆ แต่มีผลอย่างอื่น",
  canInterrupt: "ขัดจังหวะได้",
  cannotInterrupt: "ขัดไม่ได้",
  interruptHow: "ต้องใช้วิชาที่มีป้ายขัดจังหวะ",
  interruptNever: "ตั้งรับหรือหลบเท่านั้น",
  trigger: (t: Ultimate["trigger"]): string => {
    if (t.type === "hpBelow") {
      const line = t.value === 0.5 ? "เมื่อเลือดต่ำกว่าครึ่ง" : `เมื่อเลือดต่ำกว่าร้อยละ ${pct(t.value)}`;
      return t.once ? `${line} ใช้ครั้งเดียวต่อศึก` : line;
    }
    return t.every === undefined ? `ในตาที่ ${t.first} ครั้งเดียว` : `ทุก ${t.every} ตา เริ่มตาที่ ${t.first}`;
  },
  weakness: "จุดอ่อนพิเศษ",
  dropsNote: (qty: number, chance: number) => `× ${qty} · โอกาส ${pct(chance)}%`,
  dropsNone: "มันไม่ทิ้งของใดไว้",
  coins: (min: number, max: number) => (min === max ? `อีแปะ ${min}` : `อีแปะ ${min} ถึง ${max}`),
  // shortcuts
  shortcutTitle: "ทางเพิ่มความรู้",
  buyNews: (price: number) => `ซื้อข่าว ${price} อีแปะ`,
  buyNewsGives: (level: number) => `${NEWS_KIND[level] ?? ""}: ${NEWS_GIVES[level] ?? ""}`,
  useNotes: "ใช้บันทึกนักล่า",
  useNotesGives: "เปิดความรู้ครบทุกส่วนในทีเดียว",
  noNotes: "ไม่มีบันทึกนักล่าในสัมภาระ",
  notMet: "ต้องเคยสู้กับมันก่อน",
  atInnOnly: "ซื้อข่าวได้ที่หอสุราเท่านั้น",
};

export const NEWS_TEXT = {
  title: "ข่าวจากเถ้าแก่",
  back: "กลับ",
  purse: "อีแปะของเจ้า",
  greeting: "เถ้าแก่กระซิบ \"ข่าวของข้าแพงกว่าสุรา แต่ช่วยชีวิตคนได้มากกว่า\"",
  groups: { normal: "อสูรทั่วไป", strong: "จ่าฝูงและเหนือกว่า" },
  depthGroup: (name: string) => `ป่า${name}`,
  // P4-02: the tournament's opponents, grouped under the sect's place.
  placeGroup: (name: string) => `ผู้ลงประลองที่${name}`,
  orWins: (n: number) => `หรือชนะมัน ${n} ครั้ง`,
  orFights: (n: number) => `หรือสู้กับมัน ${n} ครั้ง`,
  orNote: "ไม่ต้องจ่าย",
  kind: (level: number) => NEWS_KIND[level] ?? "",
  gives: (level: number) => `เจ้าจะได้รู้: ${NEWS_GIVES[level] ?? ""}`,
  buy: (price: number) => `ซื้อ ${price}`,
  empty: "เถ้าแก่ส่ายหน้า \"ข่าวใหม่ไม่มีแล้ว\"",
  emptyHow: "ข่าวจะมีเพิ่มเมื่อเจ้าเข้าป่าชั้นที่ลึกขึ้นได้ ปราบอสูรชั้นนอกให้มากพอก่อน",
  learned: (name: string) => `เจ้าเพิ่งรู้เรื่อง${name}`,
  learnedLevel: (level: number) => `ได้${NEWS_KIND[level] ?? ""}: ${NEWS_GIVES[level] ?? ""}`,
  openPage: "ดูหน้าของมันในตำรา",
  toast: (name: string, level: number) => `เจ้ารู้เรื่อง${name}เพิ่ม: ${knowledgeName(level)}`,
};

// ---------------------------------------------------------------------------
// P3-02: the tester's breakthrough tools

/** Codes are shown on purpose: this panel is for testers. */
export const TESTER_BREAKTHROUGH_TEXT = {
  failsTitle: "จำนวนครั้งที่ทะลวงล้มเหลว",
  failsNow: (n: number) => `ตอนนี้ ${n} ครั้ง`,
  foundationTitle: "คุณภาพฐาน",
  foundationNone: "ไม่มีฐาน",
  foundationNow: (name: string) => `ตอนนี้: ${name}`,
} as const;

// ---------------------------------------------------------------------------
// P3-03: the event screen, the breakthrough screen, people

/** The five levels of a relationship, one set of words for the whole game (RELATION in the engine gives the numbers). */
const RELATION_LEVEL_NAME: Record<number, string> = {
  [-1]: "ไม่ถูกชะตา",
  0: "เพิ่งรู้จัก",
  1: "คุ้นหน้า",
  2: "ไว้ใจ",
  3: "สนิทใจ",
};
export const relationLevelName = (level: number): string => RELATION_LEVEL_NAME[level] ?? RELATION_LEVEL_NAME[0] ?? "";

/** What a core stat does, in a few words (GDD 3). */
export const STAT_GIVES: Record<keyof CoreStats, string> = {
  body: "เลือดสูงสุด พลังโจมตี และการป้องกัน",
  qi: "ลมปราณสูงสุด และความแรงของวิชา",
  mind: "ต้านสถานะผิดปกติ และเพิ่มโอกาสทะลวงขั้น",
  wit: "ความเร็ว การหลบ และการเช็คในเหตุการณ์",
  luck: "ของที่ได้ และเหตุการณ์หายาก",
};

/** The three bands the screen colours and names a chance by. A look, not a rule. */
export const CHANCE_BAND_NAME = { risky: "เสี่ยง", even: "พอลุ้น", good: "ได้เปรียบ" } as const;

export const EVENT_UI = {
  choices: "ทางเลือกของเจ้า",
  costTag: "ต้องจ่าย",
  checkOf: (stat: string, value: number) => `${stat} ${value}`,
  odds: (percent: number) => `โอกาส ${percent}%`,
  lacking: (names: string) => `ยังจ่ายไม่ไหว ขาด${names}`,
  have: (n: number) => `มี ${n}`,
  suspense: "ฟ้าดินกำลังชั่งน้ำหนักชะตาของเจ้า",
  success: "สำเร็จ",
  fail: "พลาดท่า",
  verdictLine: (stat: string, chance: number) => `เจ้าฝากชะตาไว้กับ${stat} โอกาส ${chance}%`,
  youChose: "เจ้าเลือก",
  changes: "สิ่งที่เปลี่ยนไป",
  tapSkip: "แตะที่ใดก็ได้เพื่ออ่านต่อ",
  next: "ไปต่อ",
  toFight: "เข้าสู่ศึก",
  fightLine: (foe: string) => `ศึกรออยู่เบื้องหน้า ${foe}ขวางทางเจ้าอยู่`,
  moreStory: "เรื่องราวยังไม่จบเพียงนี้",
  flagSet: "เรื่องนี้จะติดอยู่ในความทรงจำของผู้คน",
  flagCleared: "เรื่องเก่าเริ่มเลือนไปจากความทรงจำ",
  relationUp: (name: string) => `${name}มองเจ้าด้วยสายตาที่อ่อนลง`,
  relationDown: (name: string) => `${name}มองเจ้าด้วยสายตาที่เย็นลง`,
  skill: (name: string) => `เรียนรู้วิชา ${name}`,
  recipe: (name: string) => `ได้สูตร ${name}`,
  location: (name: string) => `รู้ทางไป${name}แล้ว`,
  pet: (name: string) => `${name}ยอมติดตามเจ้า`,
  // P4-08: a beast's bond changed by what happened.
  bond: (name: string) => `ความผูกพันกับ${name}`,
  bondUp: (name: string, level: string) => `${name}ไว้ใจเจ้ามากขึ้น ความผูกพันถึงระดับ${level}`,
  bondDown: (name: string, level: string) => `${name}ห่างเหินจากเจ้า ความผูกพันตกเหลือระดับ${level}`,
  beast: "สัตว์คู่กาย",
  knowledge: (name: string) => `รู้จัก${name}มากขึ้น`,
  status: (name: string) => `ติดอาการ ${name}`,
  statusDays: (days: number) => `${days} วัน`,
  statusEnded: (name: string) => `อาการ ${name} หายแล้ว`,
  lootLost: (name: string) => `สัมภาระเต็ม ต้องทิ้ง${name}ไว้`,
  qiCost: "ลมปราณ",
  qiGathered: "ปราณสะสม",
  paid: "จ่ายแล้ว",
  // P3-08: hp and time as a cost or a change.
  hp: "เลือด",
  time: "เวลา",
  slots: (n: number) => `${n} ยาม`,
  // P3-09: a way that opens because of what the player did or is.
  special: "ทางของเจ้า",
  hpOwn: (have: number, max: number) => `เลือดที่มี ${have}/${max}`,
  timeLeft: (n: number) => `วันนี้เหลือ ${n} ยาม`,
} as const;

/**
 * Why a special choice is open, in one line (P3-09). The engine says only that
 * it is open (`special`); the data says which part of the condition holds, and
 * the line names what the player has done or is, never the condition itself,
 * and never that other ways exist.
 */
export function specialLine(req: Condition | undefined, c: TextCtx): string {
  if (!req) return "ทางนี้เปิดให้เจ้า เพราะสิ่งที่เจ้าเคยผ่านมา";
  const keys = (Object.keys(req) as (keyof Condition)[]).filter((k) => req[k] !== undefined);
  if (keys.length === 1) {
    switch (keys[0]) {
      case "relationMin": {
        const npc = Object.keys(req.relationMin ?? {})[0];
        return npc ? `ทางนี้เปิดให้เจ้า เพราะ${npcName(c, npc)}ไว้ใจเจ้า` : "ทางนี้เปิดให้เจ้า เพราะน้ำใจที่เจ้าเคยมีต่อผู้คน";
      }
      case "hasItem":
        return `ทางนี้เปิดให้เจ้า เพราะเจ้ามี${itemName(c, req.hasItem ?? "")}ติดตัว`;
      case "statMin": {
        const stat = Object.keys(req.statMin ?? {})[0] as keyof CoreStats | undefined;
        return stat ? `ทางนี้เปิดให้เจ้า เพราะ${CORE_STAT_NAME[stat]}ของเจ้าฝึกมาถึงขั้นแล้ว` : "ทางนี้เปิดให้เจ้า เพราะฝีมือที่เจ้าฝึกมา";
      }
      case "realmMin":
      case "realmMax":
        return "ทางนี้เปิดให้เจ้า เพราะขั้นพลังที่เจ้าอยู่ในเวลานี้";
      case "dayMin":
        return "ทางนี้เปิดให้เจ้า เพราะวันเวลาที่ผ่านมา";
      case "defeat":
        return "ทางนี้เปิดให้เจ้า เพราะศึกที่เจ้าผ่านมาแล้ว";
      default:
        return "ทางนี้เปิดให้เจ้า เพราะสิ่งที่เจ้าเคยผ่านมา";
    }
  }
  return "ทางนี้เปิดให้เจ้า เพราะสิ่งที่เจ้าเคยทำและเป็นมา";
}

export const SEEK_TEXT = {
  exploreTitle: "สำรวจป่าหมอก",
  exploreIntro: "เจ้าจะเดินสำรวจป่าชั้นใด อาจพบเรื่องไม่คาดฝัน หรือไม่พบสิ่งใดเลย",
  go: "สำรวจชั้นนี้",
  locked: "ยังเข้าไม่ถึง",
} as const;

/** How many time slots a place action takes (P3-08: the number comes from the engine). */
export const SLOT_USE_TEXT = (slots: number) => `ใช้ ${slots} ยาม`;

export const PEOPLE_TEXT = {
  title: "ผู้คนที่เจ้ารู้จัก",
  none: "เจ้ายังไม่ได้ผูกสัมพันธ์กับผู้ใดเป็นพิเศษ",
  toNext: (name: string, short: number) => `สู่ระดับ${name} อีก ${short}`,
  top: "สนิทที่สุดแล้ว",
  topBar: "ความสัมพันธ์เต็มแล้ว",
  coldBar: (name: string, short: number) => `${name} ต้องเพิ่มอีก ${short} จึงจะพ้น`,
  cold: (name: string, short: number) => `ต้องเพิ่มอีก ${short} จึงจะพ้นจาก${name}`,
  level: (name: string) => `ระดับ: ${name}`,
} as const;

export const STATUS_UI = {
  title: "อาการที่ติดตัว",
  none: "ตอนนี้เจ้าไม่มีอาการใดติดตัว",
  daysLeft: (days: number) => `เหลือ ${days} วัน`,
  daysShort: (days: number) => `${days} วัน`,
  closeSheet: "รับทราบ",
  /** P4-07: the thin gold bar of the top bar. */
  cultivationLabel: "ปราณสะสม",
  // P4-08: "ready" says so only when the engine says every requirement holds; qi alone is not ready.
  cultivation: (have: number, need: number | null, ready: "ready" | "qi_only" | "gathering" | "top") =>
    need === null
      ? `ปราณสะสม ${have} · ขั้นสูงสุดแล้ว`
      : ready === "ready"
        ? `ปราณสะสม ${have}/${need} · พร้อมทะลวงขั้น`
        : ready === "qi_only"
          ? `ปราณสะสม ${have}/${need} · ยังขาดเงื่อนไข`
          : `ปราณสะสม ${have}/${need}`,
  fightWeak: (name: string, percent: number) => `${name}: วิชาของเจ้าเหลือแรงเพียง ${percent} ส่วนร้อย`,
  fightStrong: (name: string, percent: number) => `${name}: วิชาของเจ้าแรงขึ้นเป็น ${percent} ส่วนร้อย`,
  fightNoSkill: (name: string) => `${name}: ไม่กระทบวิชาของเจ้า`,
} as const;

export const BREAKTHROUGH_UI = {
  title: "ทะลวงขั้น",
  open: "ไปหน้าทะลวงขั้น",
  cardNote: "ดูโอกาส เงื่อนไข และราคาของความล้มเหลว",
  now: "ขั้นปัจจุบัน",
  next: "ขั้นถัดไป",
  top: "เจ้าถึงขั้นสูงสุดที่ทางนี้พาไปได้แล้ว",
  powerTitle: "พลังของเจ้า ก่อนและหลัง",
  power: { maxHp: "เลือดสูงสุด", atk: COMBAT_STAT_NAME.atk, def: COMBAT_STAT_NAME.def },
  gainAll: "ค่าหลักทุกอย่าง +1",
  gainOne: "ค่าหลักที่เจ้าเลือก +1",
  qiTitle: "ปราณสะสม",
  qiText: (have: number, need: number) => `ปราณสะสม ${have}/${need}`,
  qiMissing: (n: number) => `ปราณสะสมยังขาดอีก ${n}`,
  qiOk: "ปราณสะสมถึงเกณฑ์แล้ว",
  reqTitle: "เงื่อนไขของขั้นนี้",
  reqNone: "ไม่มีเงื่อนไขอื่นนอกจากปราณสะสม",
  reqAllMet: "ครบแล้ว",
  reqSomeMissing: "ยังขาด",
  partsTitle: "โอกาสนี้มาจากอะไรบ้าง",
  statPickHint: "แตะเลือกค่าหลักที่จะเสริม",
  met: "ผ่านแล้ว",
  unmet: "ยังขาด",
  usedUp: (name: string) => `${name}จะถูกใช้หมดเมื่อสำเร็จ`,
  chanceTitle: "โอกาสสำเร็จ",
  part: { base: "พื้นฐาน", mind: "จิต", failures: "ชดเชยจากครั้งก่อน", pill: "ยาทะลวงขั้น", sect: "ห้องฝึกของสำนัก" },
  capped: (cap: number) => `โอกาสสูงสุดไม่เกิน ${cap}%`,
  pillTitle: "ยาทะลวงขั้น",
  pillSwitch: (name: string) => `กิน${name}`,
  pillHave: (have: number) => `มี ${have} เม็ด`,
  pillNone: (name: string) => `เจ้าไม่มี${name}ติดตัว`,
  pillChance: (percent: number) => `โอกาสเป็น ${percent}%`,
  pillUsed: "ยาจะถูกใช้ไปไม่ว่าผลเป็นอย่างไร",
  statTitle: "ค่าหลักที่จะเสริมเมื่อสำเร็จ",
  failTitle: "ราคาของความล้มเหลว",
  failQi: (n: number) => `ปราณสะสมสลายไป ${n}`,
  failStatus: (name: string, days: number, desc: string) => `ติดอาการ ${name} ${days} วัน: ${desc}`,
  failBonus: (n: number) => `แต่ทุกครั้งที่ล้ม ครั้งถัดไปโอกาสเพิ่มอีก ${n}%`,
  failsSoFar: (n: number) => `ล้มมาแล้ว ${n} ครั้ง`,
  go: "ทะลวงขั้น",
  gather: "รวบรวมลมปราณ",
  gatherLine: "เจ้าหลับตา ดึงลมปราณทั้งกายมารวมกันที่ตันเถียน",
  successTitle: "ทะลวงสำเร็จ",
  failedTitle: "ลมปราณตีกลับ",
  reached: (name: string) => `เจ้าก้าวสู่ ${name}`,
  fillLine: "เลือดและลมปราณเต็มเปี่ยมอีกครั้ง",
  statGain: (name: string, delta: number) => `${name} +${delta}`,
  foundation: (name: string) => `รากฐานของเจ้าเป็น ${name}`,
  chapterEnd: "บทที่ 1 ของเส้นทางเจ้าจบลงแล้ว แต่หนทางยังทอดยาว เจ้าเล่นต่อได้",
  usedPill: (name: string) => `ใช้${name}ไปหนึ่งเม็ด`,
  failLost: (n: number) => `ปราณสะสมสลายไป ${n}`,
  failedStatus: (name: string, days: number) => `ติดอาการ ${name} ${days} วัน`,
  nextChance: (percent: number) => `ครั้งหน้าโอกาสสำเร็จจะเป็น ${percent}% ล้มเพียงบทเรียน เจ้ากลับมาลองใหม่ได้`,
  again: "กลับไปตั้งสมาธิ",
  done: "ไปต่อ",
  tapSkip: "แตะที่ใดก็ได้เพื่อข้าม",
  atHomeOnly: "ต้องทะลวงที่เรือนพัก",
} as const;

/** A requirement of a breakthrough, as what the player has to do and how far they are. */
export function requirementLine(p: ConditionPart, c: TextCtx): { text: string; progress: string | null } {
  switch (p.kind) {
    case "defeat":
      return { text: `ปราบอสูรที่${placeName(c, p.defeat.location)}ให้ครบ`, progress: `${p.have}/${p.need}` };
    case "dayMin":
      return { text: `รอให้ถึงวันที่ ${p.need}`, progress: `วันที่ ${p.have}` };
    case "realmMin":
      return { text: `บรรลุ${realmName(c, p.need)}`, progress: null };
    case "realmMax":
      return { text: `ต้องอยู่ไม่เกิน${realmName(c, p.need)}`, progress: null };
    case "hasItem":
      return { text: `หา${itemName(c, p.item)}มาไว้กับตัว`, progress: `${p.have}/${p.need}` };
    case "statMin":
      return { text: `ฝึก${CORE_STAT_NAME[p.stat]}ให้ถึง ${p.need}`, progress: `${p.have}/${p.need}` };
    case "flags":
      return { text: "ผ่านเรื่องราวบางอย่างมาก่อน", progress: null };
    case "flagsNot":
      return { text: "เรื่องบางอย่างต้องยังไม่เกิดขึ้น", progress: null };
    case "relationMin":
      return {
        text: `สนิทกับ${npcName(c, p.npc)}ให้ถึงระดับ${relationLevelName(p.needLevel)}`,
        progress: `${p.have}/${p.need}`,
      };
    case "sectRankMin":
      return { text: `เป็น${SECT_RANK_NAME[p.needRank]}ของสำนักสาขาขึ้นไป`, progress: SECT_RANK_NAME[p.rank] };
    case "sectRankMax":
      return {
        text: p.needRank === "none" ? "ยังไม่ได้เป็นศิษย์สำนัก" : `ไม่สูงกว่า${SECT_RANK_NAME[p.needRank]}`,
        progress: SECT_RANK_NAME[p.rank],
      };
    case "tournament":
      return { text: `ผลการประลองเป็น${p.allowed.map((r) => TOURNAMENT_RESULT_NAME[r]).join("หรือ")}`, progress: TOURNAMENT_RESULT_NAME[p.result] };
    case "hasPet":
      return { text: p.want ? "มีสัตว์คู่กาย" : "ยังไม่มีสัตว์คู่กาย", progress: null };
    case "petIs":
      return { text: `สัตว์คู่กายเป็น${p.allowed.map((id) => petName(c, id)).join("หรือ")}`, progress: p.pet === null ? "ยังไม่มี" : petName(c, p.pet) };
    case "petLevelMin":
      return { text: `ผูกพันกับสัตว์คู่กายถึงระดับ ${p.needLevel}`, progress: `${p.have}/${p.need}` };
  }
}

export const TESTER_PEOPLE_TEXT = {
  flagPick: "เลือกธงเรื่อง",
  flagSetGroup: "ธงที่ตั้งอยู่ (ล้างได้)",
  flagKnownGroup: "ธงที่ข้อมูลเกมรู้จัก (ตั้งได้)",
  relationSteps: "ค่าสำเร็จรูปที่คร่อมเกณฑ์ระดับ",
  qiTitle: "ปราณสะสม",
  qiNote: "ใช้เหตุการณ์ทดสอบ “ชุดทดสอบทะลวงขั้น” เพื่อเติมปราณสะสม ตำรา และยา",
} as const;

/**
 * Story text as it is laid out: the repeat mark (mai yamok) is written with a
 * space before it, and a line must not break there and leave the mark alone at
 * the start of the next line.
 */
export function layoutStory(text: string): string {
  return text.replace(/ (?=\u0e46)/g, "\u00a0");
}

/** P4-03: what the ability does at one level, in a line. */
export function petAbilityLine(a: PetAbilityNow): string {
  switch (a.kind) {
    case "strike":
      return `ทุก ${a.everyTurns} ตา ตีเสริมแรง ${Math.round(a.mult * 100)}% ของพลังโจมตีเจ้า${a.effects.length > 0 ? " และทำให้เกราะคู่ต่อสู้ร้าว" : ""}`;
    case "shield":
      return `ทุก ${a.everyTurns} ตา รับแรงของการโจมตีครั้งถัดไปแทนเจ้า ${Math.round(a.absorb * 100)}%${a.reflect > 0 ? ` และสะท้อนกลับ ${Math.round(a.reflect * 100)}% ของแรงที่รับไว้` : ""}`;
    case "kindle":
      return `ทุก ${a.everyTurns} ตา คืนลมปราณ ${a.qi} และทำให้คู่ต่อสู้ติดไหม้ ${a.burnTurns} ตา`;
  }
}
