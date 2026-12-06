// ON-03 part B: what the player reads about the sects' ladders, duels, other
// players' cards, the boards and the news inbox. Thai only, no codes. Names of
// sects, boards, items and skills come from the data or from the server.
import type { ArenaProblem, ChallengeReply } from "../../platform/arenaApi";

/** "ในอีก 3 ชั่วโมง 20 นาที" until `at`, counted from `now` (both ms since the epoch). */
export function untilText(at: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((at - now) / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `ในอีก ${m} นาที`;
  return m === 0 ? `ในอีก ${h} ชั่วโมง` : `ในอีก ${h} ชั่วโมง ${m} นาที`;
}

/** Why the arena could not be reached or used, in a sentence. */
export const PROBLEM_TEXT: Readonly<Record<ArenaProblem, string>> = {
  unreachable: "ส่งข่าวไปถึงโลกออนไลน์ไม่ได้ ขอเจ้าตรวจสัญญาณแล้วลองใหม่",
  not_open: "โลกออนไลน์ยังไม่เปิดประตูต้อนรับ ขอเจ้ารอสักพักแล้วลองใหม่",
  server: "โลกออนไลน์ปั่นป่วนอยู่ชั่วขณะ ขอเจ้าลองใหม่อีกครั้ง",
  bad_token: "โลกออนไลน์ไม่รู้จักรหัสกู้บัญชีของเครื่องนี้แล้ว จึงเปิดบันทึกอันดับให้เจ้าไม่ได้",
  not_found: "ไม่พบบันทึกที่เจ้าตามหา อาจมีผู้ลบรอยไปแล้ว",
  no_run: "เจ้ายังไม่ได้เริ่มชีวิตในโลกออนไลน์ จึงยังไม่มีชื่อขึ้นบันทึก",
  bad_request: "คำขอของเจ้าไม่ถูกต้อง ขอเจ้าลองใหม่อีกครั้ง",
};

export const ARENA_COMMON = {
  loading: "กำลังเปิดบันทึก…",
  retry: "ลองใหม่",
  close: "ปิด",
  back: "กลับ",
  offline: "บันทึกอันดับอยู่ในโลกออนไลน์ เจ้าเล่นคนเดียวในเครื่อง จึงยังเปิดดูไม่ได้ ออกสู่โลกออนไลน์เมื่อใด ชื่อของเจ้าจะขึ้นบันทึกเมื่อนั้น",
  rank: (n: number) => `อันดับ ${n}`,
  you: "เจ้า",
  yourPlace: "ที่ของเจ้า",
  realm: (name: string) => name,
  npc: "ศิษย์ประจำสำนัก",
  anon: "ผู้ปิดนาม",
  portraitOf: (name: string) => `ภาพของ${name}`,
  openCard: (name: string) => `ดูบัตรตัวละครของ${name}`,
} as const;

export const LADDER_UI = {
  title: "บันไดอันดับศิษย์",
  entry: "บันไดอันดับ",
  entryNote: "ดูอันดับศิษย์ในสำนักและท้าประลองผู้ที่อยู่เหนือเจ้า",
  tiersLabel: "ขั้นฝีมือ",
  tierYours: "ขั้นของเจ้า",
  listLabel: "อันดับศิษย์",
  challenge: "ท้าประลอง",
  challengeFor: (name: string, rank: number) => `ท้าประลอง${name} อันดับ ${rank}`,
  quota: (left: number, daily: number) => `ท้าได้อีก ${left} ครั้ง จาก ${daily} ครั้งในวันนี้`,
  quotaOut: (daily: number) => `เจ้าท้าครบ ${daily} ครั้งแล้วในวันนี้`,
  resets: (when: string) => `นับใหม่เมื่อฟ้าสาง ${when}`,
  notOnIt: "เจ้ายังไม่มีชื่อบนบันไดขั้นนี้ ชื่อจะขึ้นเมื่อเจ้าหลับไปหนึ่งคืนในฐานะศิษย์",
  mineHere: (rank: number) => `เจ้าอยู่อันดับ ${rank} ของขั้นนี้`,
  reach: "ท้าได้เฉพาะผู้ที่อยู่เหนือเจ้าไม่กี่อันดับ ชนะแล้วสลับที่กัน แพ้ไม่ตกอันดับ",
  empty: "บันไดขั้นนี้ยังว่างอยู่",
  noSect: "เจ้ายังไม่ได้เป็นศิษย์สำนักใด จึงยังไม่มีบันไดให้ปีน เข้าสอบที่ลานสำนักก่อน",
  page: (n: number) => `หน้า ${n}`,
  prev: "หน้าก่อน",
  next: "หน้าถัดไป",
  tierGone: "ขั้นนี้ไม่มีบันได",
} as const;

/** Why a challenge was turned down, one sentence for each code the server gives. */
export function challengeText(r: ChallengeReply): string {
  switch (r.kind) {
    case "started":
      return "";
    case "stale":
      return "การประลองครั้งก่อนยังค้างอยู่และเพิ่งเปลี่ยนมือ ขอเจ้าลองท้าอีกครั้ง";
    case "active":
      return "เจ้ายังประลองค้างอยู่ จึงกลับไปสู้ต่อให้จบก่อน";
    case "fail":
      return PROBLEM_TEXT[r.problem];
    case "refused": {
      const x = r.reason;
      switch (r.code) {
        case "not_on_ladder":
          return "เจ้ายังไม่มีชื่อบนบันได ชื่อจะขึ้นเมื่อเจ้าหลับไปหนึ่งคืนในฐานะศิษย์";
        case "no_such_rank":
          return "ที่นั่งนั้นไม่มีอยู่บนบันได";
        case "not_above":
          return "ท้าได้เฉพาะผู้ที่อยู่เหนือเจ้า จะท้าคนที่อยู่ใต้เท้าไม่ได้";
        case "out_of_reach":
          return x && x.code === "out_of_reach" ? `ผู้นั้นอยู่สูงเกินเอื้อม ท้าได้เพียง ${x.reach} อันดับเหนือเจ้า` : "ผู้นั้นอยู่สูงเกินเอื้อม";
        case "self":
          return "เจ้าจะท้าประลองกับตัวเองไม่ได้";
        case "not_a_traitor":
          return "ผู้นั้นไม่ใช่ผู้ทรยศสำนักของเจ้า จะตามล่าไม่ได้";
        case "below_tier":
          return "ผู้ทรยศผู้นั้นอยู่ขั้นต่ำกว่าเจ้า ตามล่าไม่ได้ ต้องเป็นผู้ที่ขั้นเท่ากันหรือสูงกว่าเจ้า";
        case "quota":
          return x && x.code === "quota" ? `วันนี้เจ้าท้าครบ ${x.daily} ครั้งแล้ว รอฟ้าสางจึงท้าได้อีก` : "วันนี้เจ้าท้าครบแล้ว รอฟ้าสางจึงท้าได้อีก";
        default:
          return "ท้าประลองครั้งนี้ไม่ได้";
      }
    }
  }
}

export const DUEL_UI = {
  title: "ประลองยุทธ์",
  vs: (name: string) => `ประลองกับ${name}`,
  rank: (n: number) => `ผู้ครองอันดับ ${n}`,
  hunt: "ตามล่าผู้ทรยศ",
  note: "ประลองครั้งนี้ไม่มีใครบาดเจ็บถาวร และเจ้าไม่เสียสิ่งของใด",
  forfeit: "ยอมแพ้",
  forfeitTitle: "จะยอมแพ้การประลองนี้หรือ",
  forfeitBody: "ยอมแพ้ถือว่าแพ้ แต่อันดับของเจ้าไม่ตก และการท้าครั้งนี้นับเป็นหนึ่งในโควตาของวัน",
  forfeitYes: "ยอมแพ้",
  forfeitNo: "สู้ต่อ",
  waiting: "รอข่าวจากลานประลอง…",
  resumed: "เจ้ากลับมาที่ลานประลองที่ค้างอยู่",
  stale: "การประลองของเจ้าเปลี่ยนไปจากที่เห็น จึงนำสภาพล่าสุดมาให้ดูใหม่",
  gone: "ลานประลองนี้จบไปแล้ว",
} as const;

export const RESULT_UI = {
  won: "เจ้าชนะ",
  lost: "เจ้าพ่าย",
  forfeit: "เจ้ายอมแพ้",
  sub: (name: string) => `การประลองกับ${name}จบลงแล้ว`,
  swapped: (from: number, to: number) => `เจ้าขึ้นจากอันดับ ${from} เป็นอันดับ ${to} ผู้แพ้ลงมาแทนที่เจ้า`,
  swappedNoFrom: (to: number) => `เจ้าขึ้นเป็นอันดับ ${to}`,
  ladderMoved: "เจ้าชนะ แต่ระหว่างที่สู้กัน ที่นั่งบนบันไดมีผู้อื่นสับเปลี่ยนไปแล้ว อันดับจึงยังไม่เปลี่ยน ลองท้าใหม่ได้อีกครั้ง",
  keptLost: "เจ้าพ่าย แต่อันดับไม่ตก ฝึกฝนแล้วกลับมาท้าใหม่ได้",
  keptHunt: "ผู้ทรยศหนีรอดไปได้ ครั้งหน้าค่อยตามล่าใหม่",
  huntWon: "เจ้าชำระความกับผู้ทรยศสำเร็จ",
  rankNow: (n: number) => `ตอนนี้เจ้าอยู่อันดับ ${n}`,
  quotaLeft: (left: number, daily: number) => `วันนี้ท้าได้อีก ${left} จาก ${daily} ครั้ง`,
  done: "กลับไปบันได",
} as const;

export const CARD_UI = {
  title: "บัตรตัวละคร",
  loading: "กำลังเปิดบัตรตัวละคร…",
  realm: "ขั้นฝีมือ",
  sect: "สำนัก",
  noSect: "ไม่สังกัดสำนัก",
  hiddenSect: "ปิดนามสำนัก",
  token: "ตราประจำสำนัก",
  city: "บ้านเกิด",
  gear: "ของที่สวมอยู่",
  empty: "ว่าง",
  slot: { weapon: "อาวุธ", armor: "เกราะ", accessory: "เครื่องประดับ", sectToken: "ตราสำนัก" } as Readonly<Record<string, string>>,
  slotOther: "ช่องพิเศษ",
  skills: "วิชาที่จัดไว้",
  noSkills: "ยังไม่ได้จัดวิชา",
  pet: "สัตว์คู่กาย",
  noPet: "ไม่มีสัตว์คู่กาย",
  petLine: (name: string, level: number) => `${name} ระดับ ${level}`,
  ranks: "อันดับในทำเนียบ",
  noRanks: "ยังไม่มีชื่อในทำเนียบใด",
  record: "ผลประลอง",
  wins: (n: number) => `ชนะ ${n}`,
  losses: (n: number) => `แพ้ ${n}`,
  stigmaTitle: "ตราบาป",
  stigma: (n: number) => `ตราบาป ${n}`,
  stigmaNote: "ผู้นี้เคยทรยศสำนัก ชื่อเสียงจึงมีรอยด่าง",
  ladderWhere: (sect: string, tier: string) => `บันไดศิษย์ ${sect} (${tier})`,
  cityWhere: (city: string) => `เมือง${city}`,
  empire: "ทั่วแคว้น",
  score: (n: number) => `${n} แต้ม`,
  challenge: "ท้าประลอง",
  close: "ปิด",
  openSkill: (name: string) => `วิชา ${name}`,
} as const;

export const HALL_UI = {
  title: "ทำเนียบยุทธภพ",
  entry: "ทำเนียบยุทธภพ",
  entryNote: "ดูชื่อผู้เก่งกาจและมั่งคั่งในเมืองและทั่วแคว้น",
  boardsLabel: "ทำเนียบ",
  scopeLabel: "ขอบเขต",
  city: "ในเมือง",
  empire: "ทั่วแคว้น",
  empty: "ทำเนียบนี้ยังไม่มีชื่อใด",
  score: (n: number) => `${n} แต้ม`,
  yourRow: "ที่ของเจ้า",
  mine: (rank: number, score: number | null) => `เจ้าอยู่อันดับ ${rank}${score === null ? "" : ` · ${score} แต้ม`}`,
  notOn: "เจ้ายังไม่มีชื่อในทำเนียบนี้",
  prev: "หน้าก่อน",
  next: "หน้าถัดไป",
  page: (n: number) => `หน้า ${n}`,
  cityHidden: "เจ้าสังกัดสำนักที่ปิดนาม จึงไม่มีทำเนียบเมือง",
} as const;

export const INBOX_UI = {
  title: "ข่าวจากยุทธภพ",
  open: "ข่าวจากยุทธภพ",
  openUnread: (n: number) => `ข่าวจากยุทธภพ ยังไม่ได้อ่าน ${n} เรื่อง`,
  badge: (n: number) => (n > 99 ? "99+" : String(n)),
  empty: "ยังไม่มีข่าวใหม่ในยุทธภพ",
  loading: "กำลังรวบรวมข่าว…",
  more: "ข่าวเก่ากว่านี้ยังมีอีก",
  markRead: "อ่านแล้ว",
  at: (ms: number): string => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },
  by: (name: string) => `จาก ${name}`,
} as const;
