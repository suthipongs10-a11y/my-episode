import type { JobRow } from "../core/jobs";
import type { Env } from "../env";

/**
 * Owner notifications by email, through the Cloudflare Email Service binding.
 * Best effort: a failed or unconfigured notification never affects a job.
 * The recipient must be a verified destination address on the account.
 */

const OUTCOME: Record<string, string> = {
  succeeded: "สำเร็จ",
  failed: "ล้มเหลว",
  budget_stopped: "หยุดเพราะถึงเพดานงบ",
  cancelled: "ถูกยกเลิก",
};

const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(micro > 0 && micro < 1_000_000 ? 4 : 2)}`;

/** Titles come from the requester: keep them on one line so they cannot forge headers or layout. */
function oneLine(s: string): string {
  let out = "";
  for (const ch of s) out += ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f ? " " : ch;
  return out.slice(0, 150);
}

const ORIGIN_KEY = "public_origin";

/**
 * Cron runs have no request to take the site's address from, so the origin
 * seen on the last proposal is remembered for links in "finished" emails.
 */
export async function rememberOrigin(db: D1Database, origin: string, now: number): Promise<void> {
  if (!/^https?:\/\/[^\s/]+$/.test(origin)) return;
  await db
    .prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE value != excluded.value")
    .bind(ORIGIN_KEY, JSON.stringify(origin), now)
    .run();
}

export async function recallOrigin(db: D1Database): Promise<string> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(ORIGIN_KEY).first<{ value: string }>();
  try {
    const v: unknown = row ? JSON.parse(row.value) : "";
    return typeof v === "string" ? v : "";
  } catch {
    return "";
  }
}

const ERROR_KEY = "last_notify_error";

export interface NotifyStatus {
  configured: boolean;
  last_error: { at: number; kind: string; code: string } | null;
}

/** What the owner sees about notifications: whether they are set up, and the last failure if any. */
export async function notifyStatus(env: Env): Promise<NotifyStatus> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(ERROR_KEY).first<{ value: string }>();
  let last: NotifyStatus["last_error"] = null;
  try {
    last = row ? (JSON.parse(row.value) as NotifyStatus["last_error"]) : null;
  } catch {
    last = null;
  }
  return { configured: Boolean(env.EMAIL && env.NOTIFY_EMAIL_TO && env.NOTIFY_EMAIL_FROM), last_error: last };
}

async function send(env: Env, kind: string, subject: string, text: string): Promise<void> {
  if (!env.EMAIL || !env.NOTIFY_EMAIL_TO || !env.NOTIFY_EMAIL_FROM) return;
  try {
    await env.EMAIL.send({ to: env.NOTIFY_EMAIL_TO, from: env.NOTIFY_EMAIL_FROM, subject, text });
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(ERROR_KEY).run();
  } catch (e) {
    // Record the error code only, so the owner can see that a notice was lost and why.
    const raw = (e as { code?: unknown } | null)?.code;
    const code = typeof raw === "string" ? raw.slice(0, 80) : e instanceof Error ? e.name : "error";
    console.error("notify email failed", code);
    try {
      await env.DB
        .prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(ERROR_KEY, JSON.stringify({ at: Date.now(), kind, code }), Date.now())
        .run();
    } catch {
      // A notification must never break a job.
    }
  }
}

export function notifyProposed(env: Env, job: JobRow, origin: string): Promise<void> {
  return send(
    env,
    "proposed",
    `[Forge] รออนุมัติ: ${oneLine(job.title)}`,
    [
      "มีงานใหม่รออนุมัติ",
      "",
      `ชื่องาน: ${oneLine(job.title)}`,
      `ประเภท: ${job.type}`,
      `ผู้เสนอ: ${oneLine(job.requested_by)}`,
      `ราคาประเมิน: ${usd(job.est_min_micro)} ถึง ${usd(job.est_max_micro)}`,
      "",
      `เปิดเพื่ออนุมัติหรือปฏิเสธ: ${origin}/#/pending/${job.id}`,
      "",
      "เงินจะไม่ออกจนกว่าจะกดอนุมัติ ข้อเสนอนี้หมดอายุใน 72 ชั่วโมง",
    ].join("\n"),
  );
}

/** A scheduled run that succeeded is emailed as the report itself. */
function reportEmail(env: Env, job: JobRow, origin: string): Promise<void> {
  const summary = job.result_json ? ((JSON.parse(job.result_json) as { summary?: string }).summary ?? "") : "";
  return send(
    env,
    "finished",
    `[Forge] รายงาน: ${oneLine(job.title)}`,
    [
      summary.slice(0, 30_000),
      "",
      "—",
      `ค่าใช้จ่ายรอบนี้: ${usd(job.spent_micro)} (เพดานต่อรอบ ${usd(job.cap_micro)})`,
      `อ่านทุกชิ้นและแหล่งอ้างอิง: ${origin}/#/results/${job.id}`,
      `หยุดหรือแก้รายงานนี้: ${origin}/#/order`,
    ].join("\n"),
  );
}

export function notifyFinished(env: Env, job: JobRow, origin: string): Promise<void> {
  const outcome = OUTCOME[job.status];
  // Rejected and expired jobs were the owner's own doing: no email.
  if (!outcome) return Promise.resolve();
  if (job.schedule_id && job.status === "succeeded") return reportEmail(env, job, origin);
  return send(
    env,
    "finished",
    `[Forge] ${outcome}: ${oneLine(job.title)}`,
    [
      `งานจบแล้ว: ${outcome}`,
      "",
      `ชื่องาน: ${oneLine(job.title)}`,
      `รหัสงาน: ${job.id}`,
      `ค่าใช้จ่ายจริง: ${usd(job.spent_micro)} (เพดาน ${usd(job.cap_micro)})`,
      ...(job.error ? [`สาเหตุ: ${oneLine(job.error)}`] : []),
      "",
      job.status === "succeeded" ? `ดูผลลัพธ์: ${origin}/#/results/${job.id}` : `ดูรายละเอียด: ${origin}/#/jobs`,
      ...(job.status === "succeeded" ? ["", `บอก Claude ให้เรียก forge_get_result ของงาน ${job.id} เพื่อดึงผลไปใช้ต่อ`] : []),
    ].join("\n"),
  );
}
