// ON-02 part B: what the player reads about the world (the birth city, the
// sects of a city, the prices outside the nine). Thai only. The names of
// cities, villages and sects are never here: they come from world/*.json.
import type { SectPrice } from "../../engine";
import { RESOURCE_NAME } from "./thai";

/** How each kind of price is told, with its numbers from the data. */
export const PRICE_TEXT = {
  examFee: (coins: number) => `ค่าสอบ ${coins} ${RESOURCE_NAME.coins} จ่ายเมื่อเริ่มสอบ`,
  exchangeMarkup: (percent: number) => `ของที่หอแลกแพงขึ้น ${percent}%`,
  breakthroughToll: (percent: number) => `ทะลวงขั้นในห้องฝึกได้โอกาสน้อยลง ${percent}%`,
  strictDuty: (days: number) => `ไม่ทำเวรครบ ${days} วันติดกัน ถูกหักแต้มผลงาน`,
  trainingToll: (percent: number) => `นั่งฝึกในห้องฝึกแต่ละครั้งเสียเลือด ${percent}% ของเลือดสูงสุด`,
  sealedLips: () => "ปิดปากเรื่องสำนักตลอดชีวิต ในบันไดอันดับของสำนักเจ้าใช้นามแฝงที่ได้รับ และชื่อเจ้าจะไม่ขึ้นทำเนียบของเมือง",
} as const;

export const WORLD_UI = {
  // The birth-city scene.
  birthKicker: "เจ้าลืมตาดูโลกที่",
  birthVillage: (village: string) => `หมู่บ้านของเจ้า ${village}`,
  birthGo: "ก้าวเข้าหมู่บ้าน",

  // The sects of a city, before the exam.
  chooseTitle: "เลือกสำนักที่จะสอบ",
  chooseIntro: (city: string) => `ใน${city} มีสำนักเปิดรับศิษย์ใหม่หลายแห่ง เลือกดูเกณฑ์ของแต่ละสำนักก่อนลงสนามสอบ`,
  nine: "หนึ่งในเก้าสำนัก",
  outer: "สำนักนอก",
  hidden: "สำนักนอกตำนาน",
  priceHead: "ราคาของสำนักนี้",
  noPrice: "ไม่มีราคาพิเศษ",
  hintHead: "คำใบ้",
  opaqueExam: "สำนักนี้ไม่บอกเกณฑ์การสอบเป็นตัวเลข ผู้ที่หาทางมาถึงได้เท่านั้นจึงจะรู้เองเมื่อถึงเวลา",
  robe: (robe: string) => `ชุด ${robe}`,
  strong: (stat: string, style: string) => `ถนัด${stat} · ${style}`,
  need: (have: number, need: number, chance: number) => `ปราณสะสม ${have}/${need} · โอกาสผ่านด่านไหวพริบ ${chance}%`,
  seeExam: "ดูข้อสอบของสำนักนี้",
  change: "เปลี่ยนสำนัก",
  sitting: (name: string) => `เจ้ากำลังสอบเข้า${name}`,

  // The member's sect page.
  header: (name: string) => `ศิษย์ ${name}`,
  trainHp: (hp: number) => `เสียเลือด ${hp}`,
  trainHpNote: (hp: number) => `ราคาของสำนัก: เลือดของเจ้าลด ${hp} ทุกครั้งที่นั่งฝึก (ไม่เหลือน้อยกว่า 1)`,
  priceNote: (text: string) => `ราคาของสำนัก: ${text}`,
  marked: (percent: number) => `+${percent}%`,

  // The character page and the status bar.
  cityLabel: "เมืองเกิด",
  villageLabel: "หมู่บ้าน",
  sectLabel: "สำนัก",
  noSect: "ยังไม่ได้เข้าสำนัก",
  barLabel: (city: string, sect: string | null) => (sect ? `${city} · ${sect}` : city),
} as const;

/** The words of a price; one of the six kinds. */
export function priceText(price: SectPrice): string {
  if ("sealedLips" in price) return PRICE_TEXT.sealedLips();
  if ("examFee" in price) return PRICE_TEXT.examFee(price.examFee.coins);
  if ("exchangeMarkup" in price) return PRICE_TEXT.exchangeMarkup(price.exchangeMarkup.percent);
  if ("breakthroughToll" in price) return PRICE_TEXT.breakthroughToll(price.breakthroughToll.percent);
  if ("strictDuty" in price) return PRICE_TEXT.strictDuty(price.strictDuty.neglectDays);
  return PRICE_TEXT.trainingToll(price.trainingToll.hpPercent);
}
