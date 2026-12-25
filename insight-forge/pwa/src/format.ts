import type { JobStatus } from "./types";

export function usd(micro: number): string {
  const v = micro / 1_000_000;
  if (v === 0) return "$0";
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
}

export function usdRange(min: number, max: number): string {
  return min === max ? usd(max) : `${usd(min)} – ${usd(max)}`;
}

export const STATUS_LABEL: Record<JobStatus, string> = {
  proposed: "รออนุมัติ",
  approved: "อนุมัติแล้ว",
  running: "กำลังรัน",
  succeeded: "สำเร็จ",
  failed: "ล้มเหลว",
  budget_stopped: "หยุดเพราะถึงเพดานงบ",
  cancelled: "ยกเลิกแล้ว",
  rejected: "ปฏิเสธแล้ว",
  expired: "หมดอายุ",
};

export const MODEL_LABEL: Record<string, string> = {
  fable: "Fable 5.2",
  opus: "Opus 5.5",
  sonnet: "Sonnet 5.5",
  haiku: "Haiku 5.5",
};

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return "เมื่อสักครู่";
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86_400) return `${Math.floor(s / 3600)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(s / 86_400)} วันที่แล้ว`;
}

/** Hours left before a proposal expires (72h after it was proposed). */
export function hoursLeft(proposedAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((proposedAt + 72 * 3_600_000 - now) / 3_600_000));
}

const SERVICE_LABEL: Record<string, string> = { meshy: "Meshy (3 มิติ)", gemini: "Gemini (ภาพ)", cartesia: "Cartesia (เสียง)" };

/** One outside-service cost, e.g. "Gemini (ภาพ): สูงสุด $1.20". */
export function externalCost(e: { service: string; amount: number; unit: string }): string {
  const label = SERVICE_LABEL[e.service] ?? e.service;
  return `${label}: สูงสุด ${e.unit === "usd_micro" ? usd(e.amount) : `${e.amount.toLocaleString("th-TH")} เครดิต`}`;
}
