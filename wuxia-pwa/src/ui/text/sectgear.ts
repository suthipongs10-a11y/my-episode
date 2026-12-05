// ON-03a part B: what the player reads about a sect's own pieces (skills,
// weapon, robe, token), about leaving or betraying a sect, and about the stigma.
// Thai only. Names of sects, items and skills come from the data; the
// consequences of leaving are the law's own lines (world/empire.json), shown as
// the engine gives them.
import { CORE_STAT_NAME } from "./thai";

// The bonus stats of an item (the schema's BONUS_STATS), by name; the screens may not import the schema.
const BONUS_NAME: Readonly<Record<string, string>> = {
  hp: "เลือดสูงสุด",
  atk: "โจมตี",
  def: "ป้องกัน",
  spd: "ความเร็ว",
  qiMax: "ลมปราณสูงสุด",
  body: CORE_STAT_NAME.body,
  qi: CORE_STAT_NAME.qi,
  mind: CORE_STAT_NAME.mind,
  wit: CORE_STAT_NAME.wit,
  luck: CORE_STAT_NAME.luck,
};

/** "จิต +1 ความเร็ว +2" from a bonus table; "" when it holds nothing. */
export function bonusLine(bonus: Readonly<Partial<Record<string, number>>>): string {
  return Object.entries(bonus)
    .filter(([, v]) => v !== undefined && v !== 0)
    .map(([k, v]) => `${BONUS_NAME[k] ?? k} ${(v ?? 0) > 0 ? "+" : ""}${v}`)
    .join(" ");
}

export const GEAR_UI = {
  title: "ของประจำสำนัก",
  intro: (sect: string) => `วิชา อาวุธ ชุด และตราที่มีเฉพาะ${sect} สวมครบทั้งอาวุธ ชุด และตราจะได้โบนัสชุด`,
  kind: {
    attack: "วิชาโจมตีประจำสำนัก",
    guard: "วิชาตั้งรับประจำสำนัก",
    weapon: "อาวุธประจำสำนัก",
    robe: "ชุดประจำสำนัก",
    token: "ตราประจำสำนัก",
  },
  // The state of a piece.
  skillKnown: "เจ้ารู้วิชานี้แล้ว",
  skillSealed: "ถูกผนึก ยังจำได้แต่ใช้ไม่ได้ จนกว่าจะหาทางคลายผนึก",
  skillNot: (cost: number, rank: string) => `ยังไม่รู้ แลกที่หอแลกได้ ${cost} แต้ม ตั้งแต่ฐานะ${rank}`,
  worn: "เจ้าสวมอยู่",
  owned: "มีอยู่ในถุง ยังไม่ได้สวม",
  itemNot: (cost: number, rank: string) => `ยังไม่มี แลกที่หอแลกได้ ${cost} แต้ม ตั้งแต่ฐานะ${rank}`,
  tokenWorn: "ติดตัวเจ้าอยู่ ถอดไม่ได้ ขายไม่ได้ จะคืนสำนักเมื่อเจ้าจากไป",
  tokenNot: "สำนักมอบให้ตอนสอบเข้าผ่าน แลกหรือซื้อไม่ได้",
  // The set.
  setTitle: "โบนัสครบชุด",
  setLine: (bonus: string) => `สวมอาวุธ ชุด และตราของสำนักครบสามชิ้น ได้ ${bonus}`,
  setOn: "ใช้อยู่ตอนนี้",
  setOff: (have: number) => `ยังไม่ครบ สวมอยู่ ${have} จาก 3 ชิ้น`,
  room: (stat: string, bonus: number) => `ห้องฝึกของสำนักฝึก${stat}ได้ถูกลง ${bonus} แต้มต่อครั้ง`,
  toExchange: "ไปที่หอแลกของสำนัก",
  // Beside the sect chooser's cards.
  cardTitle: "ของประจำสำนัก",
  cardItem: { weapon: "อาวุธ", robe: "ชุด", token: "ตรา" },
} as const;

export const TOKEN_UI = {
  slot: "ตราสำนัก",
  empty: "ว่าง",
  fixed: "ถอดไม่ได้ ตราติดตัวศิษย์ไว้จนกว่าจะจากสำนัก",
  locked: "ล็อกไว้",
} as const;

export const LEAVE_UI = {
  title: "จากสำนัก",
  intro: "ศิษย์จะจากสำนักได้สองทาง ทางไหนก็ย้อนคืนไม่ได้ อ่านผลทุกข้อก่อนตัดสินใจ",
  open: "ลาออกจากสำนัก",
  openNote: "กราบลาอย่างเปิดเผย ไม่มีตราบาป",
  betray: "ทรยศสำนัก",
  betrayNote: "หันหลังให้สำนักอย่างไร้เกียรติ ได้ตราบาป",
  // The sheet of leaving.
  leaveHead: (sect: string) => `ลาออกจาก${sect}`,
  betrayHead: (sect: string) => `ทรยศ${sect}`,
  consequences: "สิ่งที่จะเกิดกับเจ้า",
  graveMark: "เรื่องหนัก",
  graveNote: "ทรยศแล้วชื่อเสียงจะย่ำแย่ติดตัวไปนาน ตราบาปไม่หายไปในวันเดียว",
  confirmLeave: "ยืนยันลาออก",
  stepOne: "ข้าอ่านทุกข้อแล้ว ไปขั้นต่อไป",
  stepTwoHead: "ยืนยันอีกครั้ง",
  stepTwoBody: (sect: string) => `เจ้าจะทรยศ${sect}จริงหรือ เมื่อทำแล้วย้อนคืนไม่ได้`,
  hold: "ติ๊กช่องนี้เพื่อยืนยันว่าเจ้าเข้าใจผลทั้งหมดแล้ว",
  confirmBetray: "ทรยศสำนัก",
  cancel: "ยังไม่ทำ",
  back: "ย้อนกลับไปอ่านใหม่",
  needTick: "ติ๊กช่องยืนยันก่อน จึงจะกดทรยศได้",
} as const;

export const STIGMA_UI = {
  title: "ตราบาป",
  level: (n: number) => `ตราบาป ${n}`,
  badge: (n: number) => `บาป ${n}`,
  badgeLabel: (n: number) => `ตราบาป ${n} แตะเพื่อดูว่าส่งผลอย่างไร`,
  intro: "เจ้าเคยทรยศสำนัก ชื่อเสียงของเจ้าจึงมีรอยด่างติดอยู่",
  betrayals: (n: number) => `ทรยศมาแล้ว ${n} ครั้ง`,
  costsTitle: "ตอนนี้ตราบาปทำให้เจ้า",
  market: (percent: number) => `จ่ายแพงขึ้นทุกร้านในเมือง ${percent}%`,
  nine: "เข้าสอบในเก้าสำนักไม่ได้",
  hunters: (names: string) => `ศิษย์ของ${names}ท้าประลองเจ้าได้โดยไม่จำกัดอันดับ`,
  outlaw: "ชื่ออยู่ในทำเนียบคนนอกกฎ",
  redeem: (day: number) => `ตราบาปจะจางลงหนึ่งแต้มในวันที่ ${day} ถ้าเจ้าไม่ทรยศซ้ำ`,
  noRedeem: "ตราบาปจะไม่จางลงไปกว่านี้อีกแล้ว",
  floor: (n: number) => `ตราบาปจะไม่จางต่ำกว่า ${n}`,
  toCharacter: "ดูที่หน้าตัวละคร",
  close: "ปิด",
} as const;
