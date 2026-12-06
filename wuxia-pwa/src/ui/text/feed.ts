// ON-04: what the player reads on the running announcement line, the list of
// announcements and the realm's chat. Thai only, no codes. Names of cities and
// sects come from the data or from the server.
import type { ChatRefusal, RefusalNumbers } from "../../platform/feedApi";


export const FEED_UI = {
  tickerLabel: "ประกาศจากยุทธภพ",
  tickerOpen: "เปิดดูประกาศทั้งหมด",
  title: "ประกาศจากยุทธภพ",
  scopeLabel: "ขอบเขตของประกาศ",
  scopes: { all: "ทั้งหมด", empire: "ทั่วแผ่นดิน", city: "เมืองของเจ้า" },
  scopeTag: { empire: "ทั่วแผ่นดิน", city: "ในเมือง" },
  loading: "กำลังฟังข่าวจากยุทธภพ…",
  empty: "ยุทธภพยังเงียบสงบ ยังไม่มีเรื่องใดให้ประกาศ",
  more: "ดูข่าวที่เก่ากว่า",
  noMore: "ไม่มีข่าวเก่ากว่านี้แล้ว",
  close: "ปิด",
  offline: "ประกาศของยุทธภพส่งถึงเฉพาะผู้เล่นในโลกออนไลน์ เจ้าเล่นคนเดียวในเครื่อง จึงยังไม่ได้ยินข่าว",
  by: (name: string) => `ดูบัตรของ ${name}`,
  at: (at: number, now: number) => agoText(at, now),
} as const;

/** "เมื่อสักครู่", "เมื่อ 5 นาทีก่อน", "เมื่อ 3 ชั่วโมงก่อน", "เมื่อ 2 วันก่อน". */
export function agoText(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "เมื่อสักครู่";
  if (minutes < 60) return `เมื่อ ${minutes} นาทีก่อน`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `เมื่อ ${hours} ชั่วโมงก่อน`;
  return `เมื่อ ${Math.floor(hours / 24)} วันก่อน`;
}

export const FEED_SETTING = {
  title: "ประกาศวิ่ง",
  tickerOn: "แสดงแถบประกาศใต้แถบสถานะ",
  tickerOff: "ซ่อนแถบประกาศ (ยังเปิดอ่านได้จากห้องสนทนา)",
  note: "แถบนี้วิ่งข่าวใหญ่ของยุทธภพตอนเจ้าอยู่ในโลกออนไลน์ ปิดแล้วเกมไม่ถามข่าวประกาศเพิ่ม",
  mutedTitle: "ผู้ที่เจ้าปิดเสียง",
  mutedNone: "เจ้ายังไม่ได้ปิดเสียงผู้ใด",
  unmute: (name: string) => `เลิกปิดเสียง ${name}`,
  unmuteShort: "เลิกปิดเสียง",
  mutedNote: "การปิดเสียงเก็บไว้ในเครื่องนี้เท่านั้น ผู้ถูกปิดเสียงไม่รู้ตัว",
} as const;

export const CHAT_UI = {
  title: "ห้องสนทนายุทธภพ",
  back: "กลับ",
  tabsLabel: "ช่องสนทนา",
  channels: { empire: "ทั่วแผ่นดิน", city: "เมืองของข้า", sect: "สำนักของข้า" },
  heading: (channel: "empire" | "city" | "sect", place: string) =>
    place === "" ? CHAT_UI.channels[channel] : `${CHAT_UI.channels[channel]} · ${place}`,
  loading: "กำลังเปิดห้องสนทนา…",
  empty: "ห้องนี้ยังเงียบอยู่ เจ้าเป็นผู้เปิดปากคนแรกได้",
  noSect: "เจ้ายังไม่ได้เป็นศิษย์สำนักใด ห้องสนทนาของสำนักจึงยังปิดอยู่ สอบเข้าสำนักที่ลานสำนักก่อน",
  offline: "ห้องสนทนาอยู่ในโลกออนไลน์ เจ้าเล่นคนเดียวในเครื่อง จึงยังเปิดห้องไม่ได้ ออกสู่โลกออนไลน์เมื่อใดจึงพูดคุยกับผู้อื่นได้",
  placeholder: "พิมพ์ข้อความถึงผู้คนในห้องนี้",
  inputLabel: "ข้อความของเจ้า",
  send: "ส่ง",
  sending: "กำลังส่ง…",
  counter: (n: number, max: number) => `${n}/${max}`,
  you: "เจ้า",
  more: "จัดการข้อความ",
  moreFor: (name: string) => `จัดการข้อความของ ${name}`,
  actionsTitle: "จะทำอย่างไรกับข้อความนี้",
  openCard: "ดูบัตรตัวละคร",
  mute: "ปิดเสียงผู้นี้",
  report: "รายงานข้อความ",
  close: "ปิด",
  noCard: "ผู้นี้ยังไม่มีบัตรตัวละครให้ดู บัตรจะมีเมื่อเขาหลับครบหนึ่งคืน",
  mutedDone: (name: string) => `เจ้าปิดเสียง ${name} แล้ว ข้อความของเขาจะไม่ขึ้นบนจอเจ้า`,
  mutedHidden: (n: number) => (n === 1 ? "ซ่อนข้อความของผู้ที่เจ้าปิดเสียงไว้ 1 ข้อความ" : `ซ่อนข้อความของผู้ที่เจ้าปิดเสียงไว้ ${n} ข้อความ`),
  reportTitle: "รายงานข้อความนี้เพราะเหตุใด",
  reportQuote: (name: string, text: string) => `${name}: ${text}`,
  reportReasons: { abuse: "ใช้ถ้อยคำหยาบคายหรือรังแกผู้อื่น", spam: "ส่งซ้ำ ๆ หรือโฆษณา", other: "เหตุอื่น" } as Readonly<Record<string, string>>,
  reportSend: "ส่งรายงาน",
  reportSending: "กำลังส่ง…",
  reportDone: "ผู้ดูแลรับรายงานของเจ้าแล้ว ข้อความนี้จะถูกซ่อนจากผู้คนเมื่อมีผู้รายงานครบเกณฑ์ และเจ้าจะไม่เห็นมันอีก",
  reportDoneHidden: "ข้อความนี้มีผู้รายงานครบเกณฑ์แล้ว จึงถูกซ่อนจากทุกคน",
  reportAgain: "เจ้ารายงานข้อความนี้ไปแล้ว นับเป็นหนึ่งรายงานเท่านั้น",
} as const;

const days = (n: number) => `วันที่ ${n}`;

/** Why a line was turned down, one sentence for each code the server gives. */
export function chatRefusalText(code: ChatRefusal, r: RefusalNumbers | null, channel: "empire" | "city" | "sect"): string {
  switch (code) {
    case "too_new": {
      const where = channel === "empire" ? "ทั่วแผ่นดิน" : channel === "city" ? "ในเมือง" : "ในสำนัก";
      return r?.minDay !== undefined
        ? `เจ้าเพิ่งก้าวเข้ายุทธภพ ต้องผ่านไปถึง${days(r.minDay)}ก่อนจึงจะพูด${where}ได้ ขอเจ้าหลับพักอีกสักคืนสองคืน`
        : `เจ้าเพิ่งก้าวเข้ายุทธภพ ต้องผ่านไปอีกสักสองสามวันก่อนจึงจะพูด${where}ได้`;
    }
    case "empty":
      return "ข้อความว่างเปล่า ขอเจ้าเขียนอะไรสักอย่างก่อนส่ง";
    case "too_long":
      return r?.max !== undefined ? `ข้อความยาวเกินไป พูดได้ไม่เกิน ${r.max} ตัวอักษร` : "ข้อความยาวเกินไป ขอเจ้าย่อให้สั้นลง";
    case "link":
      return "ที่นี่ห้ามฝากลิงก์หรือที่อยู่เว็บ ขอเจ้าตัดส่วนนั้นออก";
    case "filtered":
      return "ข้อความของเจ้ามีถ้อยคำที่ยุทธภพไม่รับ ขอเจ้าเปลี่ยนคำแล้วส่งใหม่";
    case "rate":
      return r?.max !== undefined && r.windowSeconds !== undefined
        ? `เจ้าพูดถี่เกินไป ส่งได้ไม่เกิน ${r.max} ข้อความในรอบ ${r.windowSeconds} วินาที รอสักครู่แล้วลองใหม่`
        : "เจ้าพูดถี่เกินไป รอสักครู่แล้วลองใหม่";
    case "no_sect":
      return CHAT_UI.noSect;
  }
}
