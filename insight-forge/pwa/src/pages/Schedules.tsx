import { useState } from "react";
import { ApiError, api } from "../api";
import { STATUS_LABEL, timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { JobStatus, Schedule } from "../types";
import { Empty, Notice } from "../ui";

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

function ScheduleRowView({ s, onChanged }: { s: Schedule; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      if (ok) setMessage({ tone: "ok", text: ok });
      onChanged();
    } catch (e) {
      setMessage({ tone: "bad", text: e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ" });
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  return (
    <li className="schedule">
      <div className="card-head">
        <strong>{s.name}</strong>
        <span className={`chip ${s.enabled ? "chip-ok" : "chip-mute"}`}>{s.enabled ? "เปิดอยู่" : "ปิดอยู่"}</span>
      </div>
      <p className="hint">
        ทุกวัน {hh(s.hour)} น. · เพดานต่อรอบ {usd(s.cap_micro)} · ไม่เกินราว {usd(s.cap_micro * 30)} ต่อเดือน
      </p>
      <p className="hint">
        {s.last_run_at
          ? <>รอบล่าสุด {timeAgo(s.last_run_at)}{s.last_job_status ? ` · ${STATUS_LABEL[s.last_job_status as JobStatus] ?? s.last_job_status}` : ""}</>
          : "ยังไม่เคยรัน"}
        {s.enabled && <> · รอบถัดไป {new Date(s.next_run_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Bangkok" })}</>}
      </p>
      {s.last_error && <Notice tone="warn">{s.last_error}</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="actions">
        {s.last_job_id && <a className="btn btn-small" href={`#/results/${s.last_job_id}`}>รายงานล่าสุด</a>}
        <button className="btn btn-small" disabled={busy || !s.enabled} onClick={() => act(() => api.runSchedule(s.id), "เริ่มรอบนี้แล้ว จะได้อีเมลเมื่อเสร็จ")}>รันตอนนี้</button>
        <button className="btn btn-small" disabled={busy} onClick={() => act(() => api.setScheduleEnabled(s.id, !s.enabled))}>{s.enabled ? "ปิด" : "เปิด"}</button>
        {confirmDelete
          ? <button className="btn btn-small btn-danger" disabled={busy} onClick={() => act(() => api.deleteSchedule(s.id))}>ยืนยันลบ</button>
          : <button className="btn btn-small" disabled={busy} onClick={() => setConfirmDelete(true)}>ลบ</button>}
      </div>
    </li>
  );
}

export function Schedules({ refreshKey }: { refreshKey: number }) {
  const { data, error, reload } = usePolling(api.schedules, 30_000, [refreshKey]);
  return (
    <section className="card">
      <h2>รายงานประจำวัน</h2>
      <p className="hint">Forge รันงานเหล่านี้เองทุกวันตามเวลาที่ตั้ง (เวลาไทย) แล้วส่งรายงานทางอีเมล ไม่ต้องกดอนุมัติทีละรอบ แต่ละรอบใช้ได้ไม่เกินเพดานต่อรอบ และรวมกันไม่เกินเพดานรายเดือน</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {data && data.length === 0
        ? <Empty>ยังไม่มีรายงานประจำวัน ร่างใบสั่งงานด้านบน แล้วกด "บันทึกเป็นรายงานทุกวัน"</Empty>
        : <ul className="list">{data?.map((s) => <ScheduleRowView key={s.id} s={s} onChanged={reload} />)}</ul>}
    </section>
  );
}
