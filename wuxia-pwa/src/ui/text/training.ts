// P4-08: the words of the training page, of what one more point of a stat
// gives, and of the ways to meet a missing requirement. Every number comes
// from the engine's views; these only put it into a sentence.
import type { gameData } from "../../data";
import type { RequirementWay, StatEffect, StatEffectKind } from "../../engine";
import { P, placeNameOf } from "../world/places";
import { CORE_STAT_NAME, SECT_RANK_NAME } from "./thai";

type Data = typeof gameData;

const place = (data: Data, id: string | null) => (id === null ? "" : placeNameOf(id, data) || "ที่แห่งหนึ่ง");
const item = (data: Data, id: string) => data.items.find((i) => i.id === id)?.name ?? "ของชิ้นนั้น";
const monster = (data: Data, id: string) => data.monsters.find((m) => m.id === id)?.name ?? "อสูรตัวหนึ่ง";

export const TRAINING_UI = {
  title: "ฝึกค่าพลัง",
  intro: "ทุกครั้งที่ฝึกได้แต้มฝึกของค่านั้น แต้มครบเมื่อใด ค่านั้นขึ้นหนึ่ง แล้วเริ่มนับใหม่",
  capLine: (cap: number, realm: string) => `ใน${realm} ค่าที่ฝึกเองได้สูงสุดคือ ${cap}`,
  nextCapLine: (cap: number) => `ทะลวงขั้นถัดไปแล้วฝึกได้ถึง ${cap}`,
  noNextCap: "เจ้าอยู่ขั้นสูงสุดของบทนี้แล้ว",
  otherWays: "ยา การทะลวงขั้น และเหตุการณ์ ยังเพิ่มค่าได้แม้ถึงเพดาน",
  now: (base: number, effective: number) => (effective === base ? `ตอนนี้ ${base}` : `ตอนนี้ ${base} · รวมของสวมใส่ ${effective}`),
  points: (have: number, need: number) => `แต้มฝึก ${have}/${need}`,
  atCap: (cap: number) => `ถึงเพดาน ${cap} ของขั้นนี้แล้ว`,
  perSession: (n: number) => `ได้ ${n} แต้มต่อครั้งที่นี่`,
  sessions: (n: number) => (n <= 1 ? "ฝึกอีกครั้งเดียวก็ขึ้น" : `ฝึกอีก ${n} ครั้งจึงขึ้น`),
  gainsTitle: "เมื่อขึ้นอีกหนึ่ง",
  noGain: "ยังไม่เห็นผลที่วัดได้ในตอนนี้",
  go: (stat: string) => `ฝึก${stat}`,
  place: (name: string) => `เจ้าอยู่ที่${name}`,
  open: "ไปหน้าฝึกค่าพลัง",
  result: (stat: string, total: number) => `${stat}ของเจ้าขึ้นเป็น ${total}`,
} as const;

/** One effect of one more point, as a short phrase. */
export const STAT_EFFECT_TEXT: Record<StatEffectKind, (n: number) => string> = {
  maxHp: (n) => `เลือดสูงสุด +${n}`,
  atk: (n) => `โจมตี +${n}`,
  def: (n) => `ป้องกัน +${n}`,
  maxCastingQi: (n) => `ลมปราณสูงสุด +${n}`,
  spd: (n) => `ความเร็ว +${n}`,
  breakthrough: (n) => `โอกาสทะลวงขั้น +${n}%`,
  crit: (n) => `โอกาสตีแรง +${n}%`,
  resist: (n) => `ต้านสถานะผิดปกติ +${n}%`,
  dodge: (n) => `โอกาสหลบเมื่อสั่งหลบ +${n}%`,
  skillPower: (n) => `ความแรงของวิชา +${n}%`,
  drops: (n) => `โอกาสได้ของจากอสูร +${n}% ของเดิม`,
  check: (n) => `โอกาสผ่านการทดสอบค่านี้ในเหตุการณ์ +${n}%`,
  otherChecks: (n) => `โอกาสผ่านการทดสอบค่าอื่นในเหตุการณ์ +${n}%`,
  brew: (n) => `โอกาสปรุงยาสำเร็จ +${n}%`,
};

export const statEffectLine = (e: StatEffect): string => STAT_EFFECT_TEXT[e.kind](e.delta);

/** A way to meet a missing requirement, as the tail of a "still missing" line. */
export function wayLine(w: RequirementWay, data: Data): string {
  return P(wayText(w, data), undefined, data);
}

function wayText(w: RequirementWay, data: Data): string {
  switch (w.kind) {
    case "train":
      return w.capped
        ? `ฝึก${CORE_STAT_NAME[w.stat]}อีก ${w.times} ครั้งจนถึงเพดาน ที่เหลือต้องรอขั้นถัดไป`
        : `ฝึก${CORE_STAT_NAME[w.stat]}อีก ${w.times} ครั้ง`;
    case "buy":
      return w.open
        ? `ซื้อ${item(data, w.item)}ที่${place(data, w.place)} ${w.qty} ชิ้น ชิ้นละ ${w.price} อีแปะ`
        : `${item(data, w.item)}จะวางขายที่${place(data, w.place)}ในภายหลัง`;
    case "brew":
      return w.known ? `ปรุง${item(data, w.item)}เองที่เตา` : `เรียนสูตร${item(data, w.item)}ที่เรือนหมอยาแล้วปรุงเอง`;
    case "craft":
      return `สั่งช่างที่ตลาดทำ${item(data, w.item)}`;
    case "exchange":
      return `แลก${item(data, w.item)}ด้วยแต้มผลงานเมื่อเป็น${SECT_RANK_NAME[w.rank]}`;
    case "drop":
      return `ปราบ${monster(data, w.monster)}อาจได้${item(data, w.item)}`;
    case "story":
      return w.place === null ? `${item(data, w.item)}จะมาถึงมือเจ้าตามเรื่องราว` : `${item(data, w.item)}รอเจ้าอยู่ที่${place(data, w.place)}ตามเรื่องราว`;
  }
}

/** The joining word between ways. */
export const WAY_OR = " หรือ ";

/** The warning under the stat pick of a step inside a stage. */
export const NEXT_MAJOR_TEXT = {
  title: (realm: string) => `${realm} ต้องการ`,
  stat: (stat: string, need: number, have: number, short: number) =>
    short > 0 ? `${stat} ${need} เจ้ามี ${have} ยังขาด ${short}` : `${stat} ${need} เจ้ามี ${have} พอแล้ว`,
  hint: "ค่าที่ยังขาด เจ้าฝึกเพิ่มเองได้ทุกเมื่อที่หน้าฝึกค่าพลัง",
} as const;
