// ON-08 (part C): the words of the stable, the beasts' market tab, the full-stable
// sheet, the hatching and the bestiary's cities. Refusal sentences live in thai.ts
// (reasonSentence); this file is what the screens say around them.
import type { PetGrade } from "../../engine";

export const GRADE_NAME: Readonly<Record<PetGrade, string>> = {
  common: "สามัญ",
  rare: "หายาก",
  superb: "เลิศ",
  legend: "ตำนาน",
};

/** One line on what keeping a beast of this grade is like. */
export const GRADE_CARE: Readonly<Record<PetGrade, string>> = {
  common: "เลี้ยงง่าย กินของทั่วไปได้",
  rare: "ผูกพันช้ากว่า กินจุกว่า",
  superb: "กินเฉพาะของโปรด หิวเร็ว ผูกพันช้า",
  legend: "กินเฉพาะของหายาก ถ้าหิวเกินจะน้อยใจไม่ยอมออกรบ",
};

export const STABLE_UI = {
  navLabel: "คอกสัตว์",
  title: "คอกสัตว์",
  back: "กลับ",
  // slots
  slotsTitle: "ช่องในคอก",
  slots: (used: number, total: number) => `ใช้ ${used} จาก ${total} ช่อง`,
  slotsLeft: (n: number) => (n > 0 ? `ว่างอีก ${n} ช่อง` : "คอกเต็มแล้ว"),
  slotsEggNote: "ไข่ที่กำลังฟักก็นับเป็นหนึ่งช่อง",
  moreSlots: (next: number) => `ขยายเรือนให้ใหญ่ขึ้น คอกจะมี ${next} ช่อง`,
  moreSlotsGo: "ไปดูการขยายเรือน",
  slotsMax: "เรือนของเจ้าใหญ่ถึงที่สุดแล้ว คอกมีช่องเต็มขนาด",
  homeOnly: "เปลี่ยนตัวติดตาม ปล่อยสัตว์ และวางไข่ทำได้ที่เรือนเท่านั้น",
  // nest
  nestTitle: "รังฟักไข่",
  nestEmpty: "รังยังว่าง วางไข่สักฟองแล้วรอวันมันฟักออกมา",
  nestNone: "เจ้ายังไม่มีไข่ในสัมภาระ ออกสำรวจหรือล่าอสูรหัวหน้าในถิ่นต่าง ๆ บางทีก็พบไข่",
  nestNights: (n: number) => (n <= 1 ? "จะฟักเมื่อเจ้าตื่นนอนพรุ่งนี้" : `อีก ${n} คืนจะฟัก`),
  nestHatchDay: (day: number) => `ฟักในวันที่ ${day}`,
  nestLay: "วางไข่ในรัง",
  nestPick: "เลือกไข่ที่จะวางในรัง",
  nestPickNote: "รังกกได้ครั้งละฟองเดียว และไข่ใช้ช่องในคอกหนึ่งช่องจนกว่าจะฟัก",
  eggDays: (n: number) => `ฟัก ${n} คืน`,
  eggHave: (n: number) => `เจ้ามี ${n} ฟอง`,
  eggMay: "อาจฟักเป็น",
  eggLay: "วางลงรัง",
  // cards
  empty: "คอกยังว่างเปล่า เจ้ายังไม่มีสัตว์สักตัว ถ้าพบสัตว์เล็กที่บาดเจ็บระหว่างทางลองช่วยมันดู หรือหาไข่มากก",
  following: "ติดตามเจ้า",
  hungry: "หิว",
  sulking: "น้อยใจ",
  sulkWhy: (level: number) => `มันหิวจนน้อยใจ จะไม่ออกรบจนกว่าความผูกพันกลับถึงระดับ ${level}`,
  hungryWhy: "มันหิวจนไม่ยอมออกรบ ป้อนอาหารให้มันก่อน",
  bondLine: (level: number, max: number, name: string) => `ผูกพันระดับ ${level}/${max} · ${name}`,
  bondText: (bond: number, next: number | null) => (next === null ? `${bond} · เต็ม` : `${bond}/${next}`),
  formYoung: "ร่างลูกสัตว์",
  formGrown: "ร่างโต",
  onlyLikes: "กินเฉพาะของโปรด",
  feedState: (hungryIn: number | null, fedToday: boolean) =>
    fedToday ? "วันนี้ป้อนแล้ว" : hungryIn === null ? "" : hungryIn <= 1 ? "ถ้าไม่ป้อน พรุ่งนี้มันจะหิว" : `ถ้าไม่ป้อน อีก ${hungryIn} คืนมันจะหิว`,
  follow: "ให้ติดตาม",
  feed: "ป้อนอาหาร",
  release: "ปล่อย",
  detail: "ดูความสามารถเต็ม",
  // feeding sheet
  feedTitle: (name: string) => `ป้อน${name}`,
  feedNote: "ของโปรดให้แต้มผูกพันเต็มที่ ตัวที่กินเฉพาะของโปรดจะไม่แตะของอื่น",
  feedNoneHave: "เจ้าไม่มีของที่มันกินติดตัวเลย ลองหาของโปรดของมันจากการล่าในถิ่นของมัน",
  feedLiked: "ของโปรด",
  feedPoints: (n: number) => `ได้ ${n} แต้มผูกพัน`,
  feedGain: (n: number) => `ตอนนี้นับได้ ${n}`,
  feedHave: (n: number) => `เจ้ามี ${n}`,
  feedQuota: (left: number, limit: number) => `วันนี้ยังป้อนได้แต้มอีก ${left} จาก ${limit}`,
  feedFull: "วันนี้มันอิ่มแล้ว ป้อนอีกก็ไม่ได้แต้ม",
  feedGo: "ป้อน",
  close: "ปิด",
  // release confirm
  releaseTitle: (name: string) => `ปล่อย${name}ไปจริงหรือ`,
  releaseBody: "มันจะกลับคืนสู่ป่าเขาและเจ้าไม่ได้เงินตอบแทน ความผูกพันที่สร้างมาทั้งหมดจะหายไป เรียกกลับไม่ได้",
  releaseYes: "ปล่อยไป",
  releaseNo: "ยังก่อน",
  // market tab
  tabBeasts: "สัตว์",
  beastsHint: "พ่อค้าสัตว์ให้ราคาตามระดับของมันและความผูกพันที่เจ้าสร้างไว้ ขายแล้วเรียกคืนไม่ได้",
  beastsNone: "เจ้าไม่มีสัตว์ในคอกให้ขาย",
  beastPrice: (n: number) => `ราคา ${n} อีแปะ`,
  beastLevel: (n: number) => `ผูกพันระดับ ${n}`,
  beastSell: "ขาย",
  sellTitle: (name: string, price: number) => `ขาย${name}ในราคา ${price} อีแปะหรือไม่`,
  sellBody: (grade: string) => `เป็นสัตว์ระดับ${grade} ขายแล้วมันจะไปอยู่กับเจ้าของใหม่และเจ้าไม่ได้เห็นมันอีก`,
  sellYes: "ขายเลย",
  sellNo: "ยังก่อน",
  // the full-stable sheet
  arrivalBanner: (name: string) => `${name}รอเจ้าตัดสินใจ`,
  arrivalTitle: (name: string) => `${name}อยากอยู่กับเจ้า`,
  arrivalBody: (capacity: number) => `คอกของเจ้ามี ${capacity} ช่องและเต็มแล้ว เจ้าต้องเลือกว่าจะรับมันไว้แล้วปล่อยตัวอื่น หรือปล่อยมันไป ถ้ายังไม่เลือก มันจะรออยู่ตรงนี้`,
  arrivalRoomBody: "คอกมีที่ว่างแล้ว เจ้ารับมันเข้าคอกได้เลย",
  arrivalKeep: "รับไว้ในคอก",
  arrivalSwap: "หรือปล่อยตัวในคอกแล้วรับตัวใหม่แทน",
  arrivalSwapGo: (name: string) => `ปล่อย${name} รับตัวใหม่`,
  arrivalLetGo: "ปล่อยตัวใหม่ไป",
  arrivalLater: "ตัดสินใจทีหลัง",
  arrivalMore: (n: number) => `ยังมีอีก ${n} ตัวรออยู่`,
  arrivalConfirmSwap: (out: string, inn: string) => `ปล่อย${out}กลับป่าแล้วรับ${inn}เข้าคอกแทนใช่หรือไม่ ${out}จะไม่กลับมาอีก`,
  arrivalConfirmLetGo: (name: string) => `ปล่อย${name}กลับป่าโดยไม่รับไว้ใช่หรือไม่ เจ้าจะไม่ได้พบมันอีก`,
  arrivalYes: "ตกลง",
  arrivalNo: "กลับไปเลือก",
  // the hatching
  hatchTitle: "ไข่กำลังฟัก",
  hatchShake: "ไข่สั่นไหวเบา ๆ ในรัง",
  hatchCrack: "เปลือกไข่ร้าวออกแล้ว",
  hatchBorn: (name: string) => `${name}ออกมาแล้ว`,
  hatchFromEgg: (egg: string) => `จาก${egg}`,
  hatchJoined: "มันยอมติดตามเจ้าเลย นับแต่นี้เป็นสัตว์คู่กายของเจ้า",
  hatchStabled: "มันเข้าอยู่ในคอกของเจ้าแล้ว",
  hatchWaiting: "คอกเต็ม เจ้าต้องเลือกก่อนว่าจะรับมันไว้อย่างไร",
  hatchDone: "ตกลง",
  hatchSkip: "แตะที่ใดก็ได้เพื่อข้าม",
  // places
  toStable: "ไปคอกสัตว์",
} as const;

export const CITY_BESTIARY = {
  tabsLabel: "คัดตามเมือง",
  general: "ทั่วไป",
  generalNote: "อสูรที่ไม่ได้อยู่ประจำเมืองใด พบได้จากเหตุการณ์ สุสาน หรือทุกถิ่น",
  cityNote: (city: string) => `อสูรที่ล่าได้ใน${city}`,
  cityEmpty: (city: string) => `เจ้ายังไม่เคยพบอสูรของ${city} ไปล่าที่นั่นหรือซื้อข่าวจากหอสุรา แล้วตำรานี้จะเริ่มมีหน้า`,
  generalEmpty: "เจ้ายังไม่เคยพบอสูรในหมวดทั่วไป",
} as const;
