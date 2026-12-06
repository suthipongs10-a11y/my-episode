// ON-07c part B: what the player reads at the central market, the auction house
// and the mailbox. Thai only, no codes. The sentence of each refusal is the
// server's data (world/empire.json market.refusals); this file is what the
// screens say around them. Numbers come from the server or the engine's quote.
import type { gameData } from "../../data";
import type { MarketProblem } from "../../platform/marketApi";

type Data = typeof gameData;

/** A time of day from a server time (ms), in the Thai way ("12:00 น."). */
export function clockText(at: number): string {
  const d = new Date(at);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm} น.`;
}

/** "1 ชม. 05 นาที" / "4 นาที 09 วินาที" / "หมดเวลา": time left until `at`, counted from `now` (both ms). */
export function leftText(at: number, now: number): string {
  const s = Math.floor((at - now) / 1000);
  if (s <= 0) return "หมดเวลา";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h >= 24) return `${Math.floor(h / 24)} วัน ${h % 24} ชม.`;
  if (h > 0) return `${h} ชม. ${String(m).padStart(2, "0")} นาที`;
  return `${m} นาที ${String(sec).padStart(2, "0")} วินาที`;
}

/** Why the market could not be reached or used at all. */
export const MARKET_PROBLEM_TEXT: Readonly<Record<MarketProblem, string>> = {
  unreachable: "ส่งข่าวไปถึงตลาดไม่ได้ ขอเจ้าตรวจสัญญาณแล้วลองใหม่",
  not_open: "ตลาดกลางยังไม่เปิดประตูต้อนรับ ขอเจ้ารอสักพักแล้วลองใหม่",
  server: "ตลาดปั่นป่วนอยู่ชั่วขณะ ขอเจ้าลองใหม่อีกครั้ง",
  bad_token: "โลกออนไลน์ไม่รู้จักรหัสกู้บัญชีของเครื่องนี้แล้ว จึงเปิดตลาดให้เจ้าไม่ได้",
  no_run: "เจ้ายังไม่ได้เริ่มชีวิตในโลกออนไลน์ จึงยังเข้าตลาดไม่ได้",
  bad_request: "คำขอของเจ้าไม่ถูกต้อง ขอเจ้าลองใหม่อีกครั้ง",
};

const COMMON = {
  loading: "กำลังเปิดแผงค้า…",
  retry: "ลองใหม่",
  back: "กลับ",
  close: "ปิด",
  coins: (n: number) => `${n} อีแปะ`,
  coinsHave: (n: number) => `อีแปะในมือเจ้า ${n}`,
  qty: (n: number) => `${n} ชิ้น`,
  unit: (n: number) => `ชิ้นละ ${n} อีแปะ`,
  more: "หน้าถัดไป",
  prev: "หน้าก่อน",
  pageOf: (n: number) => `หน้า ${n}`,
  mine: "ของเจ้า",
  beast: "สัตว์คู่กาย",
  working: "กำลังส่งข่าว…",
  sellerLabel: (name: string) => `ผู้ขาย ${name}`,
  openCard: (name: string) => `ดูบัตรตัวละครของ${name}`,
} as const;

export const MARKET_UI = {
  ...COMMON,
  /** The entrances on the city market screen. */
  entranceTitle: "ตลาดกลางและหอประมูล",
  centralName: "ตลาดกลาง",
  centralNote: "ซื้อขายของกับผู้คนทั่วยุทธภพ ราคาตายตัว",
  hallName: "หอประมูลหมื่นทิศ",
  hallNote: "ประมูลของเด่น ปิดรอบวันละสองครั้ง",
  mailName: "กล่องรับของ",
  mailNote: "ของที่ซื้อ เงินที่ขายได้ และของที่ถูกคืน",
  localTitle: "ตลาดกลางและหอประมูล",
  localBody:
    "ตลาดกลางและหอประมูลหมื่นทิศอยู่ในโลกออนไลน์ ที่นั่นเจ้าค้าขายกับผู้เล่นคนอื่นได้ เจ้าเล่นคนเดียวในเครื่อง จึงยังเข้าไม่ได้ ออกสู่โลกออนไลน์เมื่อใด ประตูทั้งสองจะเปิดให้เจ้าเมื่อนั้น",
  // the central market
  title: "ตลาดกลาง",
  tabBrowse: "เดินดูแผง",
  tabMine: "แผงของเจ้า",
  sellButton: "ลงขายของ",
  filterAll: "ทั้งหมด",
  filterLabel: "ชนิดของ",
  sortLabel: "เรียงตาม",
  sorts: { priceAsc: "ราคาถูกก่อน", priceDesc: "ราคาแพงก่อน", newest: "ลงขายใหม่ก่อน", oldest: "ลงขายนานก่อน" },
  empty: "แผงว่างเปล่า ยังไม่มีผู้ใดวางขายของชนิดนี้",
  emptyMine: "เจ้ายังไม่ได้วางของบนแผงเลย แตะ “ลงขายของ” เพื่อเริ่ม",
  stackLeft: (n: number) => `เหลือ ${n}`,
  expires: (left: string) => `หมดเวลาในอีก ${left}`,
  buy: "ซื้อ",
  yours: "ของเจ้า",
  cancel: "ถอนออกจากแผง",
  openCount: (used: number, max: number) => `วางแผงอยู่ ${used} จาก ${max} รายการ`,
  // the buy sheet
  buyTitle: (name: string) => `ซื้อ${name}`,
  buyQty: "จำนวนที่ซื้อ",
  buyTotal: "ยอดรวม",
  buyConfirm: "ยืนยันซื้อ",
  buyToMail: "ของที่ซื้อจะเข้ากล่องรับของ เจ้าต้องไปกดรับเอง",
  buyBeastNote: "สัตว์ตัวนี้จะกลับไปผูกพันระดับ 1 กับเจ้า และต้องมีช่องในคอกว่างตอนกดรับ",
  stepDown: "ลดจำนวน",
  stepUp: "เพิ่มจำนวน",
  // the sell flow
  sellTitle: "ลงขายของ",
  sellPick: "เลือกของที่จะวางขาย",
  sellNothing: "เจ้าไม่มีของให้วางขาย",
  sellBag: "ในสัมภาระ",
  sellBeasts: "ในคอกสัตว์",
  sellHave: (n: number) => `มีอยู่ ${n}`,
  sellWorn: "สวมอยู่",
  sellFollower: "ติดตามเจ้าอยู่",
  sellNot: "ขายไม่ได้",
  sellQty: "จำนวนที่วางขาย",
  sellPrice: "ราคาต่อชิ้น (อีแปะ)",
  sellRange: (min: number, max: number) => `ตลาดรับราคาระหว่าง ${min} ถึง ${max} อีแปะ`,
  sellRef: (n: number) => `ราคากลาง ${n} อีแปะ`,
  sellBreakdown: "ค่าใช้จ่ายและเงินที่จะได้",
  sellTotal: "ราคารวม",
  sellListFee: "ค่าลงขาย (จ่ายตอนนี้ ไม่คืน)",
  sellSaleFee: (pct: number) => `ค่าธรรมเนียมการขาย ${pct}% (หักเมื่อขายออก)`,
  sellStigma: (extra: number) => `รวมส่วนเพิ่มของตราบาป ${extra}% แล้ว`,
  sellNet: "เงินที่จะได้สุทธิ (หากขายหมดกอง)",
  sellDeduct: "เงินที่จ่ายตอนนี้",
  sellConfirm: "ยืนยันวางขาย",
  sellNext: "ถัดไป",
  sellBackToPick: "เลือกของอื่น",
  sellHours: (h: number) => `ของจะอยู่บนแผง ${h} ชั่วโมง หากไม่มีผู้ซื้อ ของจะกลับมารอในกล่องรับของ`,
  sellBadPrice: "กรอกราคาเป็นตัวเลขจำนวนเต็ม",
  // my listings
  cancelTitle: (name: string) => `ถอน${name}ออกจากแผง?`,
  cancelBody: "ของจะกลับมารอในกล่องรับของ แต่ค่าลงขายที่จ่ายไปแล้วไม่คืน",
  cancelYes: "ถอนออก",
  cancelNo: "ยังก่อน",
  sold: (n: number) => `ขายไปแล้ว ${n}`,
  // results
  boughtOk: (name: string, qty: number, total: number) => `เจ้าซื้อ${name} ${qty} ชิ้น จ่าย ${total} อีแปะ ของรอเจ้าอยู่ในกล่องรับของ`,
  listedOk: (name: string, qty: number, fee: number) => `เจ้าวาง${name} ${qty} ชิ้นบนแผงแล้ว จ่ายค่าลงขาย ${fee} อีแปะ`,
  cancelledOk: (name: string) => `เจ้าถอน${name}ออกจากแผงแล้ว ของรอเจ้าอยู่ในกล่องรับของ`,
  stale: "สิ่งที่เจ้าเห็นไม่ใช่ล่าสุดแล้ว ข้าปรับให้ตรงกับของจริงแล้ว ดูอีกครั้งก่อนตัดสินใจ",
  // offline
  offline: "ตลาดกลางอยู่ในโลกออนไลน์ เจ้าเล่นคนเดียวในเครื่อง จึงเข้าไม่ได้",
  notAtMarket: "เจ้าต้องไปถึงตลาดของเมืองก่อนจึงจะค้าขายได้ ส่วนดูแผงนั้นดูได้จากที่ใดก็ตาม",
} as const;

export const AUCTION_UI = {
  ...COMMON,
  title: "หอประมูลหมื่นทิศ",
  roundTitle: "รอบประมูลที่จะปิดต่อไป",
  roundClose: (clock: string) => `ปิดรอบเวลา ${clock}`,
  roundLeft: (left: string) => `เหลือเวลา ${left}`,
  roundCutoff: (clock: string) => `ฝากของเข้ารอบนี้ได้ถึง ${clock}`,
  roundLast: (clock: string) => `รอบก่อนปิดไปเมื่อ ${clock}`,
  tabs: { open: "รอบนี้", mine: "ของที่ฝาก", bidding: "ที่ข้าประมูล", past: "ผลรอบก่อน" },
  empty: { open: "หอประมูลยังไม่มีของขึ้นเคาะ", mine: "เจ้ายังไม่ได้ฝากของไว้ที่หอประมูล", bidding: "เจ้ายังไม่ได้ประมูลสิ่งใดอยู่", past: "ยังไม่มีผลของรอบก่อนให้ดู" },
  depositButton: "ฝากของประมูล",
  // a lot row
  current: "ราคาปัจจุบัน",
  opening: "ราคาเปิด",
  noBids: "ยังไม่มีผู้ประมูล",
  bids: (n: number) => `ประมูลมาแล้ว ${n} ครั้ง`,
  leading: "เจ้านำอยู่",
  outbid: "ถูกประมูลทับ",
  extended: "ยืดเวลา",
  timeLeft: (left: string) => `เหลือ ${left}`,
  ended: "ปิดรอบแล้ว",
  leadBy: (name: string) => `ผู้นำ ${name}`,
  bid: "วางประมูล",
  yourLot: "ของที่เจ้าฝาก",
  resultSold: (price: number) => `เคาะที่ ${price} อีแปะ`,
  resultUnsold: "ไม่มีผู้ประมูล ของกลับคืนผู้ฝาก",
  resultWithdrawn: "ผู้ฝากถอนของคืนก่อนมีผู้ประมูล",
  // the bid sheet
  bidTitle: (name: string) => `ประมูล${name}`,
  bidAmount: "เงินประมูลของเจ้า (อีแปะ)",
  bidMin: (n: number) => `ต้องไม่ต่ำกว่า ${n} อีแปะ`,
  bidMax: (n: number) => `และไม่เกิน ${n} อีแปะ`,
  bidHeld: "เงินประมูลจะถูกกันไว้ทันที หากมีผู้ประมูลทับ เงินจะคืนเข้ากล่องรับของ",
  bidLateNote: "ประมูลในสองนาทีสุดท้าย เวลาของชิ้นนี้จะยืดออกไปอีกสองนาที",
  bidConfirm: "ยืนยันวางประมูล",
  bidAfter: (left: number) => `หลังกันเงิน เจ้าจะเหลือ ${left} อีแปะ`,
  bidBadAmount: "กรอกเงินประมูลเป็นตัวเลขจำนวนเต็ม",
  // the deposit flow
  depositTitle: "ฝากของเข้าหอประมูล",
  depositPick: "เลือกของที่จะฝากประมูล",
  depositOpening: "ราคาเปิด (อีแปะ)",
  depositMin: (n: number) => `ราคาเปิดต้องไม่ต่ำกว่า ${n} อีแปะ`,
  depositMax: (n: number) => `และเงินประมูลสูงสุดไม่เกิน ${n} อีแปะ`,
  depositBreakdown: "ค่าใช้จ่ายและเงินที่จะได้",
  depositFee: "ค่าฝากขาย (จ่ายตอนนี้ ไม่คืน)",
  depositClose: (pct: number) => `ค่าธรรมเนียมเมื่อปิดประมูล ${pct}% ของราคาที่เคาะ`,
  depositNet: "ถ้าขายได้เพียงราคาเปิด เจ้าจะได้สุทธิ",
  depositRound: (clock: string) => `ของจะขึ้นเคาะในรอบที่ปิดเวลา ${clock}`,
  depositNoReturn: "ฝากแล้วถอนกลับไม่ได้จนกว่ารอบจะปิด หากไม่มีผู้ประมูล ของจะกลับมาที่กล่องรับของ",
  depositConfirm: "ยืนยันฝากประมูล",
  withdraw: "ถอนของ",
  withdrawTitle: (name: string) => `ถอน${name}ออกจากหอประมูล?`,
  withdrawBody: "ของจะกลับมารอในกล่องรับของ แต่ค่าฝากขายที่จ่ายไปแล้วไม่คืน",
  withdrawYes: "ถอนของ",
  withdrawNo: "ยังก่อน",
  withdrawnOk: (name: string) => `เจ้าถอน${name}ออกจากหอประมูลแล้ว ของรอเจ้าอยู่ในกล่องรับของ`,
  // results
  bidOk: (name: string, amount: number) => `เจ้าประมูล${name}ด้วยเงิน ${amount} อีแปะ เงินถูกกันไว้แล้ว`,
  bidOkExtended: (name: string, amount: number) => `เจ้าประมูล${name}ด้วยเงิน ${amount} อีแปะ เงินถูกกันไว้แล้ว และเวลาของชิ้นนี้ยืดออกไปอีกสองนาที`,
  depositOk: (name: string, fee: number) => `เจ้าฝาก${name}ไว้ที่หอประมูลแล้ว จ่ายค่าฝากขาย ${fee} อีแปะ`,
  offline: "หอประมูลอยู่ในโลกออนไลน์ เจ้าเล่นคนเดียวในเครื่อง จึงเข้าไม่ได้",
} as const;

export const MAIL_UI = {
  ...COMMON,
  title: "กล่องรับของ",
  open: "กล่องรับของ",
  openUnread: (n: number) => `กล่องรับของ มี ${n} รายการรอเจ้า`,
  badge: (n: number, more: boolean) => (more ? `${n}+` : String(n)),
  empty: "กล่องรับของว่างเปล่า ไม่มีสิ่งใดรอเจ้า",
  loading: "กำลังเปิดกล่องรับของ…",
  loadFailed: "เปิดกล่องรับของไม่ได้ในตอนนี้ ขอเจ้าลองใหม่อีกครั้ง",
  coinsLine: (n: number) => `เงิน ${n} อีแปะ`,
  at: (clock: string) => `เมื่อ ${clock}`,
  claim: "รับ",
  claimAll: "รับทั้งหมด",
  claimAllNote: "ของที่ไม่มีที่เก็บจะยังรออยู่ในกล่อง",
  more: "ยังมีอีกหลายรายการ รับชุดนี้แล้วเปิดดูอีกครั้ง",
  leftTitle: "ยังรับไม่ได้",
  claimedOk: (n: number) => `เจ้ารับของแล้ว ${n} รายการ`,
  claimedNone: "ยังไม่มีรายการใดที่รับได้ ดูเหตุผลใต้แต่ละรายการ",
  claimedSome: (n: number, left: number) => `เจ้ารับของแล้ว ${n} รายการ อีก ${left} รายการยังรออยู่เพราะไม่มีที่เก็บ`,
  bagFull: "ถุงของเจ้าเต็ม จัดสัมภาระให้ว่างก่อนแล้วมารับใหม่",
  stableFull: "คอกสัตว์เต็ม ปล่อยหรือขายสัตว์สักตัวก่อนแล้วมารับใหม่",
  from: { coins: "เงินจากตลาด", item: "ของจากตลาด", beast: "สัตว์จากตลาด" },
  offline: "กล่องรับของอยู่ในโลกออนไลน์ เจ้าเล่นคนเดียวในเครื่อง จึงไม่มีสิ่งใดรออยู่",
} as const;

/** Refusals the data has no sentence for yet (the withdraw route's). */
const EXTRA_REFUSALS: Readonly<Record<string, string>> = {
  lot_has_bids: "มีผู้ประมูลของชิ้นนี้แล้ว ถอนออกไม่ได้ ต้องรอให้รอบปิด",
};

/** The sentence for a refusal: the server's own words from the data, with the numbers it gave. */
export function refusalText(data: Data, code: string, reason: { [k: string]: unknown } | null): string {
  const base = data.world.empire.market.refusals[code] ?? EXTRA_REFUSALS[code] ?? "ทำรายการนี้ไม่ได้ในตอนนี้ ขอเจ้าลองใหม่อีกครั้ง";
  const n = (key: string): number | null => (reason && typeof reason[key] === "number" ? (reason[key] as number) : null);
  switch (code) {
    case "price_out_of_range": {
      const min = n("min");
      const max = n("max");
      return min !== null && max !== null ? `${base} (รับระหว่าง ${min} ถึง ${max} อีแปะต่อชิ้น)` : base;
    }
    case "qty_out_of_range": {
      const max = n("max");
      return max !== null ? `${base} (มากสุด ${max} ชิ้น)` : base;
    }
    case "bid_too_low": {
      const min = n("min");
      return min !== null ? `${base} (ขั้นต่ำ ${min} อีแปะ)` : base;
    }
    case "bid_too_high": {
      const max = n("max");
      return max !== null ? `${base} (สูงสุด ${max} อีแปะ)` : base;
    }
    case "not_enough_coins": {
      const need = n("need");
      const have = n("have");
      return need !== null && have !== null ? `${base} (ต้องใช้ ${need} เจ้ามี ${have})` : base;
    }
    case "not_enough_items": {
      const need = n("need");
      const have = n("have");
      return need !== null && have !== null ? `${base} (ต้องใช้ ${need} เจ้ามี ${have})` : base;
    }
    case "bag_full": {
      return base;
    }
    default:
      return base;
  }
}
