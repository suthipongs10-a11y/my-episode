import { useState } from "react";
import { ApiError, api } from "../api";
import { STATUS_LABEL, timeAgo, usd, usdRange } from "../format";
import { usePolling } from "../hooks";
import type { Job, JobStatus } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";

const FILTERS: (JobStatus | "all")[] = ["all", "running", "proposed", "succeeded", "failed", "budget_stopped", "cancelled", "rejected", "expired"];

function JobCard({ job, onChanged }: { job: Job; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.cancel(job.id);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ยกเลิกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  return (
    <article className="card">
      <div className="card-head">
        <h2>{job.title}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">{job.type} · {job.requested_by} · {timeAgo(job.proposed_at)}</p>
      <Progress job={job} />
      {job.status !== "proposed" && job.status !== "rejected" && job.status !== "expired" && (
        <p className="cost-line">
          ใช้จริง <strong>{usd(job.spent_micro)}</strong>
          <span className="hint"> · ประเมิน {usdRange(job.est_min_micro, job.est_max_micro)} · เพดาน {usd(job.cap_micro)}</span>
        </p>
      )}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="actions">
        {job.status === "proposed" && <a className="btn btn-primary" href={`#/pending/${job.id}`}>ไปหน้าอนุมัติ</a>}
        {job.status === "succeeded" && <a className="btn" href={`#/results/${job.id}`}>ดูผลลัพธ์</a>}
        {job.status === "running" && (confirm ? (
          <>
            <button className="btn" onClick={() => setConfirm(false)}>ย้อนกลับ</button>
            <button className="btn btn-danger" disabled={busy} onClick={cancel}>{busy ? "กำลังยกเลิก…" : "ยืนยันยกเลิกงาน"}</button>
          </>
        ) : (
          <button className="btn" onClick={() => setConfirm(true)}>ยกเลิกงาน</button>
        ))}
      </div>
    </article>
  );
}

export function Jobs() {
  const [filter, setFilter] = useState<JobStatus | "all">("all");
  const { data, error, loading, reload } = usePolling(() => api.jobs(filter === "all" ? undefined : filter), 10_000, [filter]);

  return (
    <>
      <PageTitle title="งาน" />
      <div className="filters" role="tablist" aria-label="กรองตามสถานะ">
        {FILTERS.map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} className={`filter ${filter === f ? "filter-on" : ""}`} onClick={() => setFilter(f)}>
            {f === "all" ? "ทั้งหมด" : STATUS_LABEL[f]}
          </button>
        ))}
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {loading && !data ? <Loading /> : data && data.length === 0 ? (
        <Empty>{filter === "all" ? "ยังไม่มีงาน สั่งงานแรกได้จากแอป Claude ผ่านตัวเชื่อมต่อ Forge" : "ไม่มีงานในสถานะนี้"}</Empty>
      ) : (
        data?.map((job) => <JobCard key={job.id} job={job} onChanged={reload} />)
      )}
    </>
  );
}
