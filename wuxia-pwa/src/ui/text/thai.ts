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
import type { ActionType, EquipSlot, LoadErrorCode, Reason, ReasonCode, StepEvent, StepEventType } from "../../engine";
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
};

/** The first line of the story of an action, before what happened. null: the events say it all. */
export const ACTION_LEAD: { [K in ActionType]: string | null } = {
  travel: null,
  work: "เจ้ารับงานจากผู้เฒ่าประจำหมู่บ้าน",
  meditate: "เจ้านั่งสงบจิต รวบรวมลมปราณ",
  sleep: "เจ้าล้มตัวลงนอนจนฟ้าสาง",
  buy: null,
  sell: null,
  upgrade_home: "เจ้าลงมือซ่อมแซมเรือนพัก",
  equip: null,
  unequip: null,
};

/** The lines that tell the player what an action did. */
export function narrate(action: Action, events: readonly StepEvent[], c: TextCtx): string[] {
  const lines: string[] = [];
  const lead = ACTION_LEAD[action.type];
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
