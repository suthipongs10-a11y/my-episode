// P4-04: the Thai of the phase-4 screens: the furnace, the craftsman, the sect,
// the tournament and the companion beast, plus the one set of names the whole
// game uses for the alchemy levels, the bond levels and the fires. No game rule
// lives here: a number in a sentence is always handed in by the screen from an
// engine view, and a sentence about a rule says only what the rule is for.
//
// Voice: wuxia novel, the player is "เจ้า", one line fits a 360px screen where
// it can.
import { STATUS_NAME } from "./thai";
import gearEffects from "./gear_effects.json";

/** The shape of a piece's special in the data, as far as its wording goes. */
type GearSpecialLike = { readonly [key: string]: readonly string[] | number | boolean | undefined };

export { alchemyLevelName, bondLevelName } from "./thai";

// ---------------------------------------------------------------------------
// Names used across the whole game (one set of words each)

// ALCHEMY_LEVEL_NAME, BOND_LEVEL_NAME and FIRE_NAME live in thai.ts (the sentences of the
// events use them too); the helpers below read them.

// ---------------------------------------------------------------------------
// What a piece of gear does besides its numbers: one Thai sentence per piece,
// used by the shop, the craftsman, the bag and the character page.

const pct = (v: number): number => Math.round(v * 1000) / 10;

/**
 * The wording of each effect a gear piece can carry, in `gear_effects.json` keyed by the effect's own
 * name; `{n}` stands for the effect's number, `{pct}` for the same number as a percent and `{list}` for
 * the statuses it guards against. The file holds words only: what an effect does is the engine's.
 */
const EFFECT_LINE = gearEffects as Readonly<Record<string, string>>;

/** The sentence of a gear piece's special effect; "" for a piece without one. */
export function gearSpecialLine(special: GearSpecialLike | null | undefined): string {
  if (!special) return "";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(special)) {
    const line = EFFECT_LINE[key];
    if (line === undefined || value === undefined || value === false) continue;
    if (Array.isArray(value)) parts.push(line.replace("{list}", value.map((s) => STATUS_NAME[s as keyof typeof STATUS_NAME] ?? "").join("และ")));
    else if (typeof value === "number") parts.push(line.replace("{n}", String(value)).replace("{pct}", String(pct(value))));
    else parts.push(line);
  }
  return parts.join(" และ");
}

export const GEAR_TEXT = {
  special: "ผลพิเศษ",
  /** Said of the piece worn in the same slot when it has an effect the new one does not. */
  wornLoses: (line: string) => `ของที่สวมอยู่มีผลพิเศษ ถ้าเปลี่ยนจะเสียไป: ${line}`,
} as const;

// ---------------------------------------------------------------------------
// Where things are sold, and what an item can be used for (the bag's sheet)

export const USES_TEXT = {
  title: "ใช้ทำอะไรได้",
  intro: "ของก้อนเดียวไปได้หลายทาง เลือกให้ดีว่าจะใช้ทางใด",
  sellTag: "ขาย",
  sell: (price: number) => `ขายได้ชิ้นละ ${price} อีแปะ`,
  sellWhere: (places: string) => `ที่${places}`,
  noBuyer: "ไม่มีใครรับซื้อของชิ้นนี้",
  brew: "ปรุงยา",
  brewKnown: (product: string, qty: number) => `${product} ต้องใช้ ${qty} ชิ้นต่อชุด`,
  brewUnknown: "ยังมีสูตรยาที่ใช้ของชิ้นนี้อีก เจ้ายังไม่ได้เรียน",
  craft: "สั่งทำ",
  craftLine: (name: string, qty: number, labor: number) => `${name} ต้องใช้ ${qty} ชิ้น และค่าแรง ${labor} อีแปะ`,
  sect: "ส่งสำนัก",
  sectLine: (points: number) => `ส่งสำนักได้ชิ้นละ ${points} แต้มผลงาน`,
  pet: "ป้อนสัตว์คู่กาย",
  petLine: (name: string, points: number, liked: boolean) => `${name}กินแล้วได้ ${points} แต้มผูกพัน${liked ? " ของโปรดมัน" : ""}`,
  canNow: "ทำได้ตอนนี้",
  cannot: (why: string) => `ตอนนี้ยังทำไม่ได้: ${why}`,
  none: "ของชิ้นนี้ยังไม่มีทางใช้อื่นนอกจากถือไว้",
  sectOnly: "ต้องเป็นศิษย์สำนักก่อนจึงจะส่งได้",
} as const;

// ---------------------------------------------------------------------------
// The apothecary's recipe list

export const RECIPES_UI = {
  title: "สูตรยาของหมอยา",
  hint: "ปรุงยาแต่ละอย่างได้ต่อเมื่อรู้สูตรและฝีมือถึงขั้น วัตถุดิบก้อนเดียวกันก็ใช้ทางอื่นได้ เลือกสูตรที่คุ้มกับของที่เจ้ามี",
  skill: "ฝีมือปรุงยาของเจ้า",
  level: (n: number, max: number, name: string) => `ระดับ ${n}/${max} · ${name}`,
  xp: (xp: number, next: number | null) => (next === null ? `ฝีมือสูงสุดแล้ว (${xp})` : `ประสบการณ์ ${xp}/${next}`),
  knownTitle: "สูตรที่เจ้ารู้แล้ว",
  learnTitle: "สูตรที่ยังเรียนได้",
  otherTitle: "สูตรที่ยังไม่มีผู้สอน",
  noKnown: "เจ้ายังไม่รู้สูตรใดเลย",
  effect: "ผลของยา",
  minSkill: (n: number, name: string) => `ฝีมือขั้นต่ำ: ระดับ ${n} (${name})`,
  skillOk: "ฝีมือของเจ้าถึงแล้ว",
  skillLow: (have: number) => `ฝีมือเจ้าตอนนี้ระดับ ${have}`,
  needs: "ใช้วัตถุดิบ",
  haveOf: (have: number, need: number) => `มี ${have}/${need}`,
  anyOf: (names: string) => `${names} อย่างใดอย่างหนึ่ง`,
  price: (coins: number) => (coins > 0 ? `${coins} อีแปะ` : "ไม่คิดค่าเรียน"),
  learn: (coins: number) => (coins > 0 ? `เรียนสูตร ${coins} อีแปะ` : "รับสูตร"),
  known: "เรียนแล้ว",
  conditionTitle: "เงื่อนไขที่หมอยาตั้งไว้",
  notTaught: "หมอยาไม่สอนสูตรนี้ ต้องไปได้มาทางอื่น",
  toFurnace: "ไปที่เตาปรุงยา",
  noFurnaceHere: "ที่นี่ไม่มีเตา",
  learnedLine: (name: string) => `เจ้าได้สูตร${name}แล้ว`,
  choicesNote: "ใส่ตัวใดตัวหนึ่งจากสองอย่าง ได้ยาคนละระดับ",
  grade: (product: string) => `ได้${product}`,
} as const;

// ---------------------------------------------------------------------------
// The furnace

export const FURNACE_UI = {
  title: "เตาปรุงยา",
  pickRecipe: "สูตรที่จะปรุง",
  change: "เปลี่ยนสูตร",
  noKnown: "เจ้ายังไม่รู้สูตรยาใดเลย ไปเรียนที่เรือนหมอยาก่อน",
  toRecipes: "ไปเรือนหมอยา",
  skill: "ฝีมือปรุงยา",
  level: (n: number, max: number, name: string) => `ระดับ ${n}/${max} · ${name}`,
  xp: (xp: number, next: number | null) => (next === null ? `ประสบการณ์ ${xp} · สูงสุดแล้ว` : `ประสบการณ์ ${xp}/${next}`),
  tooLow: (need: number) => `ต้องฝีมือระดับ ${need}`,
  ingredients: "วัตถุดิบ",
  ingredientHave: (have: number, need: number) => `มี ${have} · ต้องใช้ ${need}`,
  choiceTitle: "เลือกวัตถุดิบที่จะใส่",
  choiceGives: (product: string) => `ได้${product}`,
  fireTitle: "ไฟ",
  sizeTitle: "ขนาดเตา",
  firePills: (n: number) => `ได้ยา ${n} เม็ด`,
  sizeLine: (sets: string, pills: number) => `${sets} ได้ยา ${pills} เม็ด`,
  chanceTitle: "โอกาสสำเร็จ",
  partsTitle: "โอกาสนี้มาจากอะไรบ้าง",
  part: { base: "สูตรนี้", skill: "ฝีมือปรุงยา", mind: "จิต", fire: "ไฟที่เลือก" } as const,
  cap: "โอกาสถูกบีบให้อยู่ระหว่างต่ำสุดกับสูงสุดที่เตาจะให้ได้",
  winTitle: "ถ้าสำเร็จ",
  win: (name: string, n: number) => `ได้${name} ${n} เม็ด`,
  winXp: (xp: number) => `ฝีมือปรุงยาได้ประสบการณ์ ${xp}`,
  failTitle: "ถ้าล้มเหลว",
  fail: (list: string) => `วัตถุดิบทั้งหมดไหม้เสียไป: ${list} ไม่ได้ยา ไม่ได้ประสบการณ์`,
  go: "ปรุงยา",
  noFurnaceTitle: "ที่นี่ยังไม่มีเตา",
  noFurnaceHome: (level: string) => `เรือนพักของเจ้ายังไม่มีเตา ต้องอัปเกรดเรือนจนเป็น ${level} ก่อน หรือไปปรุงที่เรือนหมอยา`,
  noFurnaceElsewhere: (place: string) => `เตาปรุงยามีที่${place} หรือที่เรือนพักเมื่อเรือนของเจ้ามีเตา`,
  toUpgrade: "ไปอัปเกรดเรือน",
  gather: "ก่อไฟใต้เตา",
  gatherLine: "ควันบางลอยขึ้นจากปากเตา เจ้าเฝ้าดูสีของเปลวไฟ",
  beat: {
    prepare: { title: "เตรียมตัวยา", line: "เจ้าวางตัวยาเรียงบนโต๊ะข้างเตา ชั่งทีละอย่างให้ตรงสัดส่วนที่สูตรบอก" },
    fire: { title: "ก่อไฟใต้เตา", line: "ควันบางลอยขึ้นจากปากเตา เจ้าเฝ้าดูสีของเปลวไฟอย่างไม่กะพริบตา" },
    infuse: { title: "หลอมรวมตัวยา", line: "เจ้าส่งลมปราณผ่านฝ่ามือลงสู่เตา ตัวยาหมุนวนรวมเป็นหนึ่งเดียว" },
  } as const,
  qiGot: (n: number, total: number) => `ปราณสะสมเพิ่ม ${n} รวมเป็น ${total}`,
  tapSkip: "แตะที่ใดก็ได้เพื่อข้าม",
  success: "ยาเข้าที่",
  failed: "ยาไหม้ก้นเตา",
  rolled: (chance: number) => `โอกาสสำเร็จของครั้งนี้ ${chance}%`,
  got: (name: string, n: number) => `ได้${name} ${n} เม็ด`,
  lostOne: (name: string, n: number) => `เสีย${name} ${n}`,
  xpGot: (xp: number) => `ประสบการณ์ปรุงยา +${xp}`,
  levelUp: (n: number, name: string) => `ฝีมือขึ้นเป็นระดับ ${n} · ${name}`,
  noXp: "ครั้งนี้ไม่ได้ประสบการณ์",
  again: "ปรุงอีกครั้งด้วยตัวเลือกเดิม",
  againWhy: (why: string) => `ปรุงอีกไม่ได้: ${why}`,
  back: "กลับไปที่เตา",
} as const;

// ---------------------------------------------------------------------------
// The craftsman

export const CRAFT_UI = {
  title: "ช่างสั่งทำ",
  hint: "นำวัตถุดิบมาพร้อมค่าแรง ช่างตีให้เสร็จทันที ไม่มีวันพลาด ของที่ได้เป็นของชิ้นใหม่ ไม่ใช่ของที่สวมอยู่",
  empty: "ช่างยังไม่มีของให้สั่งทำ",
  slot: (name: string) => `ช่อง${name}`,
  materials: "วัตถุดิบ",
  materialLine: (qty: number, have: number) => `ต้อง ${qty} · มี ${have}`,
  labor: (n: number) => `ค่าแรง ${n} อีแปะ`,
  vsWorn: (name: string) => `เทียบกับ${name}ที่สวมอยู่`,
  vsEmpty: "ช่องนี้ยังว่าง สวมแล้วได้เพิ่มทั้งหมด",
  noChange: "ค่าพลังไม่เปลี่ยน",
  owned: (n: number) => `เจ้ามีชิ้นนี้อยู่แล้ว ${n} ชิ้น`,
  make: "สั่งทำ",
  doneTitle: (name: string) => `ช่างตี${name}เสร็จแล้ว`,
  doneAsk: "เจ้าจะสวมเลยหรือไม่",
  wearNow: "สวมเลย",
  keep: "เก็บไว้ก่อน",
  wearNowReplace: (name: string) => `สวมแทน${name}`,
  mats: "ใช้วัตถุดิบไปแล้ว",
  stat: { maxHp: "เลือดสูงสุด", maxCastingQi: "ลมปราณสูงสุด", atk: "โจมตี", def: "ป้องกัน", spd: "ความเร็ว", body: "กาย", qi: "ลมปราณ", mind: "จิต", wit: "ไหวพริบ", luck: "วาสนา" } as const,
} as const;

// ---------------------------------------------------------------------------
// Shops

export const SHOP_UI = {
  here: (place: string) => `เจ้าอยู่ที่${place}`,
  sellElsewhere: (places: string) => `ร้านนี้ไม่รับซื้อของชิ้นนี้ ไปขายที่${places}`,
  sellNowhere: "เป็นของที่ไม่มีใครรับซื้อ",
  // P4-08
  boughtTitle: (name: string) => `เจ้าได้${name}มาแล้ว`,
  special: "ผลพิเศษ",
  worn: "สวมอยู่",
} as const;

// ---------------------------------------------------------------------------
// The sect: the entrance exam, and the page of a disciple

export const EXAM_UI = {
  title: "สอบเข้าสำนักสาขา",
  intro: "ผู้คุมสอบยืนรอที่หน้าลาน สำนักสาขารับศิษย์ใหม่จากการสอบสามด่าน",
  ruleTitle: "เกณฑ์ผ่าน",
  rule: (need: number, total: number) => `ผ่านเพียง ${need} จาก ${total} ด่านก็ถือว่าสอบผ่าน ไม่ต้องผ่านครบทุกด่าน`,
  slots: (n: number) => `การสอบใช้เวลา ${n} ยาม`,
  stage: { qi: "ด่านปราณสะสม", wit: "ด่านไหวพริบ", body: "ด่านกาย" } as const,
  qi: (need: number) => `ผู้คุมวัดปราณสะสมของเจ้า ต้องถึง ${need} ด่านนี้ไม่ต้องออกแรงอะไรเลย`,
  qiState: (have: number, need: number, passes: boolean) => `ปราณสะสมของเจ้า ${have}/${need} · ${passes ? "ด่านนี้ผ่านแน่" : "ยังไม่ถึงเกณฑ์"}`,
  wit: (stat: string) => `ผู้คุมถามปริศนาหนึ่งข้อ ต้องใช้${stat}ของเจ้าตอบ`,
  witState: (stat: string, value: number, dc: number, chance: number) => `${stat}ของเจ้า ${value} เทียบเกณฑ์ ${dc} · โอกาสผ่าน ${chance}%`,
  body: (rounds: number) => `ลงมือกับคู่ซ้อมให้ชนะภายใน ${rounds} ตา`,
  bodyNote: "ถ้าล้มหรือหมดตา ด่านนี้ไม่ผ่าน แต่ไม่มีใครหามเจ้ากลับเรือน และเจ้าไม่เสียสิ่งใด",
  foe: "คู่ซ้อม",
  openBook: "เปิดตำราดูคู่ซ้อม",
  rewardTitle: "ถ้าสอบผ่าน",
  reward: (skill: string, fame: number) => `ได้เป็นศิษย์นอก ได้เรียนวิชา ${skill} และชื่อเสียง ${fame}`,
  perfect: (fame: number) => `ผ่านครบทั้งสามด่านได้ชื่อเสียงเพิ่มอีก ${fame}`,
  retry: (day: number) => `ผู้คุมให้เจ้ากลับมาสอบใหม่ได้ตั้งแต่วันที่ ${day}`,
  go: "เข้าสอบ",
  discipleOnly: "ส่วนอื่นของลานสำนัก เช่นเวร ห้องฝึก หอแลก และการประลอง เป็นของศิษย์ ต้องสอบเข้าให้ผ่านก่อน",
  // The two stages told before the fight of the body stage.
  introTitle: "ผู้คุมสอบตรวจเจ้า",
  introWait: "ผู้คุมจดผลลงใบสอบทีละด่าน",
  passed: "ผ่าน",
  failed: "ไม่ผ่าน",
  qiTold: (passed: boolean) => (passed ? "ปราณสะสมของเจ้าถึงเกณฑ์" : "ปราณสะสมของเจ้ายังไม่ถึงเกณฑ์"),
  witTold: (passed: boolean, chance: number | null) =>
    `${passed ? "เจ้าตอบปริศนาได้" : "เจ้าตอบปริศนาไม่ได้"}${chance === null ? "" : ` (โอกาสผ่านครั้งนี้ ${chance}%)`}`,
  toBody: "ผู้คุมพาเจ้าไปที่ลานซ้อม ด่านสุดท้ายรออยู่",
  goBody: "ขึ้นลานซ้อมด่านกาย",
  // The end sheet.
  endPassed: "สอบผ่านแล้ว",
  endFailed: "สอบไม่ผ่าน",
  bodyTold: (how: "won" | "lost" | "time_up", rounds: number | null) =>
    how === "won"
      ? "ด่านกาย: เจ้าชนะคู่ซ้อมได้ทันเวลา"
      : how === "time_up"
        ? `ด่านกาย: ครบ ${rounds ?? 0} ตาแล้วคู่ซ้อมยังยืนอยู่ ผู้คุมสั่งหยุดมือ`
        : "ด่านกาย: เจ้าล้มลงกลางลาน ผู้คุมสั่งหยุดมือ",
  endPassBody: "ผู้คุมสอบพยักหน้า ชื่อเจ้าถูกจดลงทะเบียนศิษย์ของสำนักสาขา",
  endFailBody: "เจ้าผ่านไม่ถึงสองด่าน แต่สำนักไม่ได้ปิดประตูใส่เจ้า",
  endNoPunish: "ไม่มีใครหามเจ้ากลับ และเจ้าไม่เสียสิ่งใด",
  rank: (name: string) => `บัดนี้เจ้าเป็น${name}`,
  skillLearned: (name: string) => `ได้เรียนวิชา ${name}`,
  fameGot: (n: number) => `ชื่อเสียง +${n}`,
  retryDay: (day: number) => `สอบใหม่ได้ตั้งแต่วันที่ ${day}`,
  back: "กลับไปหน้าสำนัก",
  roundsLeft: (n: number) => `เหลืออีก ${n} ตา`,
  bodyChip: "ด่านกายของการสอบ",
} as const;

export const SECT_UI = {
  title: "สำนักสาขา",
  hint: "ทุกอย่างในสำนักใช้แต้มผลงานเป็นเงินตรา และแต้มก้อนเดียวใช้ได้ทางเดียวต่อครั้ง เลือกให้ดี",
  rankTitle: "ฐานะของเจ้า",
  points: "แต้มผลงาน",
  pointsNow: (n: number) => `${n} แต้ม`,
  earned: (n: number) => `เคยได้มารวม ${n} แต้ม`,
  earnedNote: "แต้มที่เคยได้รวมนับเฉพาะที่หามาได้ ใช้ไปแล้วก็ไม่ลด ไว้วัดทางเลื่อนขั้น",
  promoteTitle: (name: string) => `ทางไปเป็น${name}`,
  promoteEarned: (have: number, need: number) => `แต้มที่เคยได้รวม ${have}/${need}`,
  promoteRealm: (name: string, ok: boolean) => `บรรลุ${name} · ${ok ? "ถึงแล้ว" : "ยังไม่ถึง"}`,
  promoteGo: (name: string) => `ขอเลื่อนเป็น${name}`,
  topRank: "เจ้าอยู่ฐานะสูงสุดที่สำนักสาขาจะให้ได้แล้ว",
  // The weight a disciple carries.
  burdenTitle: "ภาระของศิษย์",
  burdenNone: "วันนี้เจ้าทำเวรแล้ว ยังไม่มีภาระค้าง",
  burdenIdle: (idle: number, days: number, penalty: number) => `เจ้าไม่ได้ทำเวรมา ${idle} วันแล้ว ถ้าครบ ${days} วันติดกัน สำนักจะหักแต้มผลงาน ${penalty}`,
  burdenFresh: (days: number, penalty: number) => `ศิษย์ที่ไม่ทำเวรครบ ${days} วันติดกัน จะถูกหักแต้มผลงาน ${penalty}`,
  dutyTitle: "เวรของสำนัก",
  dutyLine: (points: number, slots: number) => `กวาดลาน หาบน้ำ เฝ้ายาม ใช้ ${slots} ยาม ได้ ${points} แต้ม ทำได้วันละครั้ง`,
  dutyGo: "ทำเวร",
  dutyDone: "วันนี้ทำเวรแล้ว",
  offerTitle: "ส่งแก่นอสูรให้สำนัก",
  offerNote: "แก่นอสูรก้อนเดียวขายได้ ปรุงยาได้ สั่งทำของได้ ป้อนสัตว์ได้ หรือส่งสำนักเป็นแต้มผลงาน เลือกทางเดียวต่อก้อน",
  offerLine: (points: number) => `ชิ้นละ ${points} แต้ม`,
  offerHave: (n: number) => `เจ้ามี ${n} ชิ้น`,
  offerOne: "ส่ง 1 ชิ้น",
  offerAll: "ส่งทั้งหมด",
  trainTitle: "ห้องฝึกของสำนัก",
  trainLine: (cost: number, qi: number, slots: number) => `ใช้ ${cost} แต้ม ${slots} ยาม ได้ปราณสะสม ${qi}`,
  trainGo: "นั่งฝึกในห้องฝึก",
  btTitle: "ทะลวงขั้นในห้องฝึก",
  btLine: (cost: number, percent: number) => `ห้องฝึกช่วยเพิ่มโอกาส ${percent}% แต่ต้องจ่าย ${cost} แต้มทุกครั้งที่ลอง ไม่ว่าสำเร็จหรือไม่`,
  btNow: (chance: number) => `โอกาสสำเร็จในห้องฝึก ${chance}%`,
  btGo: "ไปหน้าทะลวงขั้น",
  btTop: "เจ้าอยู่ขั้นสูงสุดที่ทางนี้พาไปได้แล้ว",
  exchangeTitle: "หอแลกของสำนัก",
  exchangeNote: "แลกวิชาและของด้วยแต้มผลงาน ของที่ระดับยังไม่ถึงจะล็อกไว้",
  cost: (n: number) => `${n} แต้ม`,
  exchangeGo: "แลก",
  known: "เจ้ามีวิชานี้แล้ว",
  haveItem: (n: number) => `เจ้ามีอยู่ ${n} ชิ้น`,
  lockedRank: (name: string) => `ล็อก · ต้องเป็น${name}`,
  forRank: (name: string) => `สำหรับ${name}ขึ้นไป`,
  tournamentTitle: "ประลองศิษย์ใหม่",
  tournamentLine: "สามรอบรวด ผู้ชนะได้ตำแหน่งและรางวัล",
  tournamentOpen: "ไปหน้าประลอง",
  tournamentDone: (result: string) => `ผลของเจ้า: ${result}`,
  tournamentWaiting: "เจ้ายังอยู่ในการประลอง กลับไปขึ้นเวทีรอบถัดไป",
  sections: { status: "ฐานะและทางเลื่อนขั้น", duty: "เวรและภาระ", offer: "ส่งแก่นอสูร", train: "ห้องฝึก", exchange: "หอแลก", tournament: "ประลอง" } as const,
  open: "กางดู",
  close: "พับเก็บ",
  dutyNote: (n: number) => `ทำเวรครั้งนี้ได้ ${n} แต้ม`,
} as const;

// ---------------------------------------------------------------------------
// The tournament

export const TOURNAMENT_UI = {
  title: "ประลองศิษย์ใหม่",
  intro: "สามรอบรวด ชนะทุกรอบได้ตำแหน่งชนะเลิศ แพ้รอบใดก็จบการประลองที่รอบนั้น แต่การแพ้ไม่ทำให้เจ้าเสียสิ่งใด",
  warnTitle: "ก่อนก้าวขึ้นเวที",
  warnOnce: "ลงประลองได้ครั้งเดียวเท่านั้น",
  warnDay: "การประลองใช้เวลาทั้งวัน เมื่อลงแล้วเจ้าทำอย่างอื่นไม่ได้จนกว่าจะจบ",
  warnHours: (slot: string) => `ลงชื่อได้ตั้งแต่เช้าตรู่ถึงยาม${slot}เท่านั้น`,
  warnQi: (heal: number) => `ระหว่างรอบเลือดฟื้น ${heal}% ของเลือดสูงสุด แต่ลมปราณไม่ฟื้นเลย`,
  warnPill: "ยาฟื้นปราณกินระหว่างรอบได้ เพราะลมปราณไม่ฟื้นเอง เตรียมติดตัวไว้",
  warnWho: (rank: string, realm: string) => `ผู้ลงต้องเป็น${rank}ที่บรรลุ${realm}ขึ้นไป`,
  warnHard: "คู่ต่อสู้รอบหลังเก่งกว่ารอบแรกมาก ผู้ที่เพิ่งก้าวเข้าขั้นนี้แทบไม่มีทางถึงรอบชิง ไม่ต้องอายที่จะตกรอบ ไปซื้อข่าวและจัดวิชาก่อน",
  bracket: "สายการแข่ง",
  round: (n: number) => `รอบที่ ${n}`,
  unknownFoe: "ยังไม่รู้จักคู่ต่อสู้",
  stateWon: "ชนะแล้ว",
  stateLost: "แพ้รอบนี้",
  stateCurrent: "รอบนี้",
  foeHp: (hp: number) => `เลือด ${hp}`,
  foeTraits: "นิสัย",
  you: "ตัวเจ้า",
  youLine: (maxHp: number, atk: number, def: number, spd: number) => `เลือดสูงสุด ${maxHp} · โจมตี ${atk} · ป้องกัน ${def} · เร็ว ${spd}`,
  newsLine: (level: number, price: number) => `ข่าวระดับ ${level} ที่หอสุรา ${price} อีแปะ`,
  newsNone: "ข่าวของคนนี้เจ้ารู้ครบแล้ว",
  prizes: "รางวัลตามตำแหน่ง",
  prizeLine: (place: string, items: string, fame: number) => `${place}: ${items ? `${items} · ` : ""}ชื่อเสียง ${fame}`,
  winPoints: (n: number) => `ชนะแต่ละรอบได้แต้มผลงาน ${n}`,
  ways: "ทางเตรียมตัว",
  toMap: "ไปซื้อข่าว (เปิดแผนที่)",
  toLoadout: "จัดวิชาและเข็มขัด",
  toBag: "ดูสัมภาระ (กินยา)",
  enter: "ลงประลอง",
  confirmTitle: "ลงประลองเดี๋ยวนี้หรือ",
  confirmBody: "ลงได้ครั้งเดียว ใช้ทั้งวัน และถอนตัวกลางคันไม่ได้ ลมปราณไม่ฟื้นระหว่างรอบ เจ้าเตรียมยาและวิชาพร้อมหรือยัง",
  confirmYes: "ลงเลย",
  confirmNo: "ยังก่อน",
  newsWhere: (place: string) => `ซื้อได้ที่${place}`,
  // between rounds
  betweenTitle: (n: number) => `พักหลังชนะรอบที่ ${n}`,
  betweenHp: (hp: number, max: number) => `เลือด ${hp}/${max}`,
  betweenQi: (qi: number, max: number) => `ลมปราณ ${qi}/${max}`,
  betweenNext: "คู่ต่อสู้รอบถัดไป",
  betweenQiNote: "ลมปราณไม่ฟื้นระหว่างรอบ ถ้าเหลือน้อย กินยาฟื้นปราณก่อนขึ้นเวที",
  next: "ขึ้นเวทีรอบถัดไป",
  fighting: "เจ้ากำลังอยู่บนเวที",
  // finished
  doneTitle: "การประลองจบแล้ว",
  doneChampion: "เจ้าชนะเลิศการประลองศิษย์ใหม่ ชื่อเจ้าเป็นที่พูดถึงทั่วสำนัก",
  doneRunner: "เจ้าได้รองชนะเลิศ ก้าวไปถึงรอบชิงแล้ว",
  doneOut: (round: number) => `เจ้าตกรอบที่ ${round} แต่เจ้าลงเวทีได้ ก็ไม่ได้ขายหน้าสิ่งใด`,
  doneNote: "การประลองศิษย์ใหม่ลงได้ครั้งเดียว เจ้าเล่นต่อได้ตามปกติ",
  // end sheet
  roundWonTitle: (n: number) => `ชนะรอบที่ ${n}`,
  roundWonBody: "เจ้าลงจากเวทีไปพักชั่วครู่ ยังเหลือรอบต่อไปรออยู่",
  contribution: (n: number) => `แต้มผลงาน +${n}`,
  fame: (n: number) => `ชื่อเสียง +${n}`,
  toTournament: "กลับไปหน้าประลอง",
  championTitle: "ชนะเลิศ",
  championBody: "เสียงเชียร์ดังไปทั้งลาน ผู้คุมประกาศชื่อเจ้าเป็นผู้ชนะ",
  runnerTitle: "รองชนะเลิศ",
  runnerBody: "เจ้าพ่ายในรอบชิงอย่างสมศักดิ์ศรี ผู้ชมปรบมือให้ทั้งสองฝ่าย",
  outTitle: (round: number) => `ตกรอบที่ ${round}`,
  outBody: "เจ้าพ่ายบนเวที แต่ผู้ชมเห็นแล้วว่าเจ้ากล้าขึ้นมา",
  noPunish: "การแพ้ที่นี่ไม่ทำให้เจ้าเสียของหรืออีแปะ ไม่มีใครหามเจ้ากลับเรือน และเจ้าเล่นต่อได้ทันที",
  prizeGot: "รางวัลที่ได้",
} as const;

// ---------------------------------------------------------------------------
// The companion beast

export const PET_UI = {
  navLabel: "คู่กาย",
  title: "สัตว์คู่กาย",
  none: "เจ้ายังไม่มีสัตว์คู่กาย ถ้าพบสัตว์เล็กที่บาดเจ็บระหว่างทาง ลองช่วยมันดู",
  formYoung: "ร่างลูกสัตว์",
  formGrown: "ร่างโตเต็มวัย",
  bondTitle: "ความผูกพัน",
  bond: (level: number, max: number, name: string) => `ระดับ ${level}/${max} · ${name}`,
  bondBar: (bond: number, next: number | null) => (next === null ? `แต้มผูกพัน ${bond} · เต็มแล้ว` : `แต้มผูกพัน ${bond}/${next}`),
  abilityTitle: "ความสามารถตอนนี้",
  nextTitle: (level: number) => `เมื่อผูกพันถึงระดับ ${level}`,
  nextGrows: "ร่างของมันจะเติบโตขึ้น",
  nextSecond: "มันจะมีความสามารถที่สองเพิ่มมา",
  nextSame: "ความสามารถยังเท่าเดิม แต่เจ้ากับมันสนิทกันขึ้นอีกขั้น",
  second: "ความสามารถที่สอง",
  secondLocked: (level: number) => `ปลดได้เมื่อผูกพันถึงระดับ ${level}`,
  maxed: "ความผูกพันเต็มแล้ว ไม่มีขั้นถัดไป",
  fullTitle: "ความหิว",
  hungry: "มันหิวจนไม่ยอมออกรบ และความผูกพันลดลงทุกวันจนกว่าเจ้าจะป้อนอาหารให้มัน",
  hungryChip: "สัตว์คู่กายหิว",
  hungryShort: "สัตว์หิว",
  hungryWarn: "สัตว์คู่กายของเจ้าหิว จะไม่ช่วยรบจนกว่าจะได้กิน ป้อนก่อนเข้าสู้",
  fedToday: "วันนี้มันได้กินแล้ว",
  hungryIn: (nights: number) => `ถ้าไม่ได้กินอีก ${nights} คืน มันจะหิวและไม่ยอมออกรบ`,
  quotaTitle: "โควตาของวัน",
  quota: (left: number, limit: number) => `ป้อนวันนี้ยังได้แต้มผูกพันอีก ${left} จาก ${limit}`,
  quotaOut: "วันนี้มันอิ่มแล้ว ป้อนอีกก็ไม่ได้แต้ม พรุ่งนี้ค่อยป้อนใหม่",
  wins: (done: number, limit: number) => `แต้มจากการชนะศึกที่มันได้ลงมือ วันนี้ ${done}/${limit}`,
  foodsTitle: "ของที่ป้อนได้",
  foodsNote: "ของก้อนเดียวกันขายได้ ปรุงยาได้ หรือส่งสำนักได้ ป้อนสัตว์เป็นอีกทางหนึ่งเท่านั้น",
  food: (points: number) => `ได้ ${points} แต้มผูกพัน`,
  foodGain: (gain: number) => `ตอนนี้นับได้จริง ${gain}`,
  liked: "ของโปรด",
  have: (n: number) => `เจ้ามี ${n}`,
  feed: "ป้อน",
  fedNote: (name: string) => `${name}กินแล้ว`,
  gainFloat: (n: number) => `+${n}`,
  levelUpTitle: (level: number) => `ผูกพันถึงระดับ ${level}`,
  growTitle: "มันเติบใหญ่แล้ว",
  growBody: "ร่างของมันเปลี่ยนไปแล้ว เจ้ามองแล้วแทบจำไม่ได้",
  sated: "มันหายหิวแล้ว พร้อมออกรบเคียงข้างเจ้า",
  joinedTitle: (name: string) => `${name}เป็นสัตว์คู่กายของเจ้า`,
  joinedBody: "ดูมันได้ที่เมนูล่าง ป้อนอาหารให้มัน ผูกพันกันมากเท่าใดมันยิ่งช่วยเจ้าได้มาก",
  refusedBody: (name: string) => `${name}ไม่ยอมอยู่ร่วมกับตัวที่เจ้าเลี้ยงอยู่แล้ว`,
  toPet: "ไปดูสัตว์คู่กาย",
  skip: "แตะที่ใดก็ได้เพื่อข้าม",
  winBond: (n: number) => `ชนะศึกที่มันลงมือ ความผูกพัน +${n}`,
  // the fight
  fightIn: (n: number) => `อีก ${n} ตาจะลงมือ`,
  fightNow: "ลงมือตานี้",
  fightGuard: "ตั้งกระดองแล้ว",
  fightHungry: "หิว ไม่ช่วยรบ",
  fightHungryWhy: "มันหิวจนไม่ยอมออกรบ ต้องป้อนอาหารก่อนการต่อสู้",
  fightNotIn: "ไม่ได้ร่วมศึกนี้",
  fightAbility: { strike: "พุ่งตี", shield: "กางโล่รับแทน", kindle: "โปรยไฟ" } as const,
} as const;

export const BATTLE_P4 = {
  petAria: (name: string, state: string) => `${name} ${state}`,
  examBody: "ด่านกายของการสอบ",
  tournamentRound: (n: number) => `ประลองรอบที่ ${n}`,
  roundsLeft: (n: number) => `เหลืออีก ${n} ตา`,
} as const;

// ---------------------------------------------------------------------------
// The breakthrough screen's additions

export const BREAKTHROUGH_P4 = {
  sectScreenTitle: "ทะลวงขั้นในห้องฝึก",
  sectTitle: "ส่วนของห้องฝึก",
  sectLine: (percent: number, cost: number) => `ห้องฝึกของสำนักช่วยเพิ่มโอกาส ${percent}% แลกกับแต้มผลงาน ${cost} ทุกครั้งที่ลอง ไม่ว่าสำเร็จหรือไม่`,
  sectHave: (n: number) => `แต้มผลงานของเจ้า ${n}`,
  sectPrice: (cost: number) => `ห้องฝึกยังเก็บแต้มผลงาน ${cost} และไม่คืนแม้ล้มเหลว`,
  sectPaid: (n: number) => `ใช้แต้มผลงาน ${n}`,
  foundationTitle: "เลือกยาสร้างฐาน",
  foundationNote: "เจ้ามียาสร้างฐานหลายระดับ เม็ดที่เลือกกำหนดฐานของเจ้า และฐานนี้ติดตัวไปถึงบทถัดไป เปลี่ยนไม่ได้อีก",
  foundationGives: (quality: string, percent: number) => (percent > 0 ? `ได้${quality} พลังต่อสู้เพิ่ม ${percent}%` : `ได้${quality}`),
  confirmTitle: (pill: string) => `กลืน${pill}เลยหรือไม่`,
  confirmBody: (quality: string) => `ถ้าทะลวงสำเร็จ ฐานของเจ้าจะเป็น${quality}ถาวร ติดตัวไปถึงบทถัดไป ถ้าล้มเหลว ยาจะยังไม่หายไป`,
  confirmYes: "กลืนเลย",
  confirmNo: "ยังก่อน",
} as const;

// ---------------------------------------------------------------------------
// The tester's shortcuts to the phase-4 screens (a page opened with ?dev=1 only)

export const TESTER_P4 = {
  title: "ทางลัดของเฟส 4",
  note: "แต่ละปุ่มสั่งการกระทำของผู้ทดสอบหลายอย่างต่อกัน ผ่านเอนจินทั้งหมด",
  bundle: {
    brew: "ของปรุงยา + 1000 อีแปะ",
    craft: "ของสั่งทำ + 1000 อีแปะ",
    sect: "ลำดับ 4 + แก่นอสูร + ยา",
    foundation: "ลำดับ 6 + ยาสร้างฐาน 2 ระดับ",
    pet: "ได้ลูกนกเพลิง (เรียกเหตุการณ์)",
    food: "อาหารสัตว์",
    hunger: "ข้ามไป 4 วัน (ให้สัตว์หิว)",
  },
} as const;

// ---------------------------------------------------------------------------
// Captions under the pictures of art pack 15 (the hero doing what the page is about)

export const ACT_CAPTION = {
  buy: "เจ้าเลือกซื้อของที่ต้องใช้",
  sell: "เจ้าขายของที่ไม่จำเป็นต้องถือไว้",
  craft: "เจ้ายืนดูช่างตีของตามที่สั่ง",
  learnRecipe: "เจ้าตั้งใจศึกษาสูตรยาจากหมอยา",
  sectRoom: "เจ้านั่งฝึกในห้องฝึกของสำนัก",
  sectExchange: "เจ้ารับคัมภีร์จากหอตำราอย่างนอบน้อม",
  sectCore: "เจ้าส่งแก่นอสูรให้สำนักจดบัญชี",
  sectSpar: "ก่อนเข้าสอบ เจ้าซ้อมมือกับศิษย์ร่วมสำนัก",
  track: "เจ้าตามรอยอสูรก่อนลงมือล่า",
  camp: "เลือดเจ้าพร่อง เจ้าพักแผลข้างกองไฟกลางป่า",
} as const;
