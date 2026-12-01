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
import type { Action, CoreStats, PlayerView, TimeSlot } from "../../engine";
import type { gameData } from "../../data";

type Data = typeof gameData;
/** What a sentence may look up: names live in the data, never in this file. */
export interface TextCtx {
  data: Data;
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

export const CORE_STAT_NAME: Record<keyof CoreStats, string> = {
  body: "กาย",
  qi: "ปราณ",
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
};

export const PROTAGONIST_NAME: Record<PlayerView["protagonist"], string> = {
  p_male: "ชายหนุ่ม",
  p_female: "หญิงสาว",
};

/** Item kinds, for the tag in the bag. */
export const ITEM_KIND_NAME: Record<Data["items"][number]["kind"], string> = {
  weapon: "อาวุธ",
  armor: "เกราะ",
  accessory: "เครื่องประดับ",
  pill: "ยา",
  material: "วัตถุดิบ",
  misc: "ของทั่วไป",
};

// ---------------------------------------------------------------------------
// Lookups that never show an id

const placeName = (c: TextCtx, id: string) => c.data.locations.find((l) => l.id === id)?.name ?? "ที่แห่งนั้น";
const itemName = (c: TextCtx, id: string) => c.data.items.find((i) => i.id === id)?.name ?? "ของชิ้นหนึ่ง";
const realmName = (c: TextCtx, order: number) => c.data.realms.find((r) => r.order === order)?.name ?? "ขั้นถัดไป";
const monsterName = (c: TextCtx, id: string) => c.data.monsters.find((m) => m.id === id)?.name ?? "คู่ต่อสู้";
const skillName = (c: TextCtx, id: string) => c.data.skills.find((s) => s.id === id)?.name ?? "วิชานั้น";
/** A skill or an ultimate by id. */
const moveName = (c: TextCtx, id: string | null) =>
  id === null
    ? "การโจมตี"
    : (c.data.skills.find((s) => s.id === id)?.name ??
      c.data.monsters.flatMap((m) => m.ultimates).find((u) => u.id === id)?.name ??
      "ท่าหนึ่ง");
const depthName = (c: TextCtx, location: string, depth: number) =>
  c.data.locations.find((l) => l.id === location)?.depths?.find((d) => d.depth === depth)?.name ?? "ชั้นนั้น";
const who = (side: "player" | "foe") => (side === "player" ? "เจ้า" : "คู่ต่อสู้");

/** Combat statuses (P2-01). */
export const STATUS_NAME: Record<"poison" | "burn" | "stun" | "slow" | "bind" | "blind", string> = {
  poison: "พิษ",
  burn: "ไหม้",
  stun: "มึนงง",
  slow: "เชื่องช้า",
  bind: "พันธนาการ",
  blind: "ตาพร่า",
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
  if (cond.realmMin !== undefined) parts.push(`ต้องบรรลุขั้น${realmName(c, cond.realmMin)}`);
  if (cond.realmMax !== undefined) parts.push(`ขั้นพลังต้องไม่เกิน${realmName(c, cond.realmMax)}`);
  if (cond.hasItem !== undefined) parts.push(`ต้องมี${itemName(c, cond.hasItem)}`);
  if (cond.statMin !== undefined) {
    for (const [stat, min] of Object.entries(cond.statMin) as [keyof CoreStats, number | undefined][]) {
      if (min !== undefined) parts.push(`ต้องมี${CORE_STAT_NAME[stat]}ถึง ${min}`);
    }
  }
  if (cond.flags !== undefined) parts.push("ต้องผ่านเรื่องราวบางอย่างก่อน");
  if (cond.flagsNot !== undefined) parts.push("ต้องยังไม่เกิดเรื่องราวบางอย่าง");
  if (cond.defeat !== undefined) parts.push(`ต้องปราบอสูรที่${placeName(c, cond.defeat.location)}ให้ได้ก่อน`);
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
    sentence: (r, c) => `ตลาดไม่ขาย${itemName(c, r.item)}`,
    short: () => "ไม่ขาย",
  },
  cannot_sell: {
    sentence: (r, c) => `ตลาดไม่รับซื้อ${itemName(c, r.item)}`,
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
    sentence: (r) => `ปราณไม่พอ ต้องใช้ ${r.need} เจ้ามี ${r.have}`,
    short: (r) => `ต้องใช้ปราณ ${r.need}`,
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
};

type AnySpec = ReasonSpec<Reason>;
const reasonSpec = (r: Reason): AnySpec => REASON_TEXT[r.code] as unknown as AnySpec;

export const reasonSentence = (r: Reason, c: TextCtx): string => reasonSpec(r).sentence(r, c);
export const reasonShort = (r: Reason, c: TextCtx): string => reasonSpec(r).short(r, c);

// ---------------------------------------------------------------------------
// What happened

export const EVENT_TEXT: { [K in StepEventType]: (e: Extract<StepEvent, { type: K }>, c: TextCtx) => string } = {
  traveled: (e, c) => `เจ้าเดินทางถึง${placeName(c, e.to)}`,
  time_passed: (e) =>
    e.slot === null ? "ฟ้ามืดสนิท ยามของวันนี้หมดแล้ว" : `เวลาล่วงไป บัดนี้ยาม${TIME_SLOT_NAME[e.slot]}`,
  new_day: (e) => `วันที่ ${e.day} เริ่มต้นขึ้น`,
  restored: () => "เลือดและปราณของเจ้าฟื้นเต็มที่",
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
  unequipped: (e, c) => `เจ้าถอด${itemName(c, e.item)}ออกจากช่อง${EQUIP_SLOT_NAME[e.slot]}`,
  fight_started: (e, c) => `${monsterName(c, e.foe)}ขวางทางเจ้า`,
  foe_entered: (e, c) => `${monsterName(c, e.foe)}อีกตัวพุ่งเข้ามา`,
  fight_round: (e) => `ตาที่ ${e.round}`,
  fight_turn: (e, c) => {
    const w = who(e.side);
    switch (e.kind) {
      case "attack":
        return `${w}โจมตี`;
      case "skill":
        return `${w}ใช้${moveName(c, e.move)}`;
      case "guard":
        return "เจ้าตั้งรับ";
      case "dodge":
        return "เจ้าเตรียมหลบ";
      case "item":
        return `เจ้าใช้${e.item === null ? "ยา" : itemName(c, e.item)}`;
      case "run":
        return "เจ้าพยายามหนี";
      case "charge":
        return `${w}รวมพลัง${moveName(c, e.move)}`;
      case "gathering":
        return `${w}ยังรวมพลังอยู่`;
      case "release":
        return `${w}ปล่อย${moveName(c, e.move)}`;
      case "stunned":
        return `${w}มึนงง เสียตานี้`;
      case "taunt":
        return "คู่ต่อสู้หัวเราะเยาะ เสียตานี้";
      case "wasted":
        return "คู่ต่อสู้เสียตาไปเปล่า ๆ";
      case "escape":
        return "คู่ต่อสู้หนีไป";
    }
  },
  fight_hit: (e) =>
    `${who(e.target)}เสียเลือด ${e.damage}${e.crit ? " คริติคอล" : ""}${e.advantage === "strong" ? " ได้เปรียบธาตุ" : e.advantage === "weak" ? " เสียเปรียบธาตุ" : ""}`,
  fight_miss: (e) => (e.cause === "dodged" ? `${who(e.target)}หลบได้` : `${who(e.by)}ตาพร่า พลาดเป้า`),
  fight_status: (e) => {
    const name = STATUS_NAME[e.status];
    switch (e.change) {
      case "added":
        return `${who(e.target)}ติด${name}`;
      case "removed":
        return `${name}บน${who(e.target)}หายไป`;
      case "resisted":
        return `เจ้าต้านทาน${name}ได้`;
      case "immune":
        return `ของสวมใส่กัน${name}ให้เจ้า`;
    }
  },
  fight_mod: (e) => `${MOD_STAT_NAME[e.stat]}ของ${who(e.target)}${e.value >= 0 ? "เพิ่มขึ้น" : "ลดลง"} ${e.turns} ตา`,
  fight_tick: (e) => `${who(e.target)}เสียเลือด ${e.damage} จาก${STATUS_NAME[e.status]}`,
  fight_heal: (e) => `${who(e.target)}ฟื้นเลือด ${e.amount}`,
  fight_qi: (e) => (e.delta >= 0 ? `ปราณของเจ้าเพิ่ม ${e.delta}` : `ปราณของเจ้าลด ${-e.delta}`),
  fight_interrupt: (e, c) =>
    e.success ? `เจ้าขัดจังหวะ${moveName(c, e.move)}สำเร็จ` : `แรงไม่พอจะขัดจังหวะ${moveName(c, e.move)}`,
  fight_phase: (e, c) => `${monsterName(c, e.foe)}คลั่ง พลังเปลี่ยนไป`,
  fight_stolen: (e, c) => `คู่ต่อสู้ฉก${itemName(c, e.item)}ไป ${e.qty} ชิ้น`,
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
    }
  },
  loot_lost: (e, c) => `สัมภาระเต็ม เจ้าต้องทิ้ง${itemName(c, e.item)}ไว้`,
  knowledge: (e, c) =>
    e.level === 0 ? `เจ้าพบ${monsterName(c, e.monster)}เป็นครั้งแรก` : `เจ้ารู้จัก${monsterName(c, e.monster)}มากขึ้น ขั้น ${e.level}`,
  carried_home: (e) => `มีคนหามเจ้ากลับเรือนพัก อีแปะหายไป ${e.coinsLost}`,
  streak_summary: (e, c) =>
    `ล่า${monsterName(c, e.monster)}ต่อเนื่อง ชนะ ${e.won} จาก ${e.fought} ครั้ง เสียเลือด ${e.hpLost}`,
  skill_learned: (e, c) => `เจ้าเรียนรู้${skillName(c, e.skill)}`,
  loadout_set: (e, c) => (e.skill === null ? `ช่องวิชาที่ ${e.slot + 1} ว่างลง` : `เจ้าตั้ง${skillName(c, e.skill)}ไว้ในช่องที่ ${e.slot + 1}`),
  belt_set: (e, c) => (e.item === null ? `ช่องเข็มขัดที่ ${e.slot + 1} ว่างลง` : `เจ้าเหน็บ${itemName(c, e.item)}ไว้ที่เข็มขัด`),
  item_used: (e, c) =>
    `เจ้ากิน${itemName(c, e.item)}${e.hpGained > 0 ? ` ฟื้นเลือด ${e.hpGained}` : ""}${e.qiGained > 0 ? ` ฟื้นปราณ ${e.qiGained}` : ""}`,
};

/** The first line of the story of an action, before what happened. null: the events say it all. */
export const ACTION_LEAD: { [K in ActionType]: string | null } = {
  travel: null,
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
};

/** The same for the tester's group, which only a page opened with ?dev=1 can do. */
export const TESTER_LEAD: { [K in TesterActionType]: string } = {
  tester_add_coins: "ผู้ทดสอบเพิ่มอีแปะให้เจ้า",
  tester_set_realm: "ผู้ทดสอบปรับขั้นพลังของเจ้า",
  tester_give_item: "ผู้ทดสอบมอบของให้เจ้า",
  tester_next_day: "ผู้ทดสอบข้ามไปยังวันถัดไป",
  tester_learn_skill: "ผู้ทดสอบสอนวิชาให้เจ้า",
  tester_start_fight: "ผู้ทดสอบเรียกคู่ต่อสู้มาประลองกับเจ้า",
};

/** The lines that tell the player what an action did. */
export function narrate(action: Action, events: readonly StepEvent[], c: TextCtx): string[] {
  const lines: string[] = [];
  const lead = action.type.startsWith("tester_")
    ? TESTER_LEAD[action.type as TesterActionType]
    : ACTION_LEAD[action.type as ActionType];
  if (lead !== null) lines.push(lead);
  for (const e of events) lines.push((EVENT_TEXT[e.type] as (e: StepEvent, c: TextCtx) => string)(e, c));
  return lines;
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
  maxCastingQi: "ปราณสูงสุด",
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
  qiPerSlot: "ปราณต่อยาม",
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
  sub: "ฟ้าสางอีกครั้ง เจ้าตื่นขึ้นพร้อมเลือดและปราณที่เต็มเปี่ยม",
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
