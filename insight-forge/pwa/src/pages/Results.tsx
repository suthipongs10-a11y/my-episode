import { api } from "../api";
import { timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { Job } from "../types";
import { Empty, Loading, Notice, PageTitle, Row } from "../ui";

function ResultCard({ job, open }: { job: Job; open: boolean }) {
  const r = job.result;
  const findings = r?.findings ?? [];
  return (
    <article className={`card ${open ? "card-focus" : ""}`} id={`result-${job.id}`}>
      <h2>{job.title}</h2>
      <p className="hint">{job.type} · จบ{job.finished_at ? timeAgo(job.finished_at) : ""} · ใช้จริง {usd(job.spent_micro)}</p>
      {r?.summary && <p className="summary">{r.summary}</p>}
      <dl className="rows">
        {r?.pr_url && <Row label="PR"><a href={r.pr_url} target="_blank" rel="noreferrer">เปิด PR ใน GitHub</a></Row>}
        {r?.branch && <Row label="กิ่ง"><code>{r.branch}</code></Row>}
      </dl>
      {r?.files && r.files.length > 0 && (
        <details open={open}>
          <summary>ไฟล์ ({r.files.length})</summary>
          <ul className="files">{r.files.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
        </details>
      )}
      {findings.length > 0 && (
        <details open={open}>
          <summary>สิ่งที่พบ ({findings.length})</summary>
          <ul className="list">
            {findings.map((f, i) => (
              <li key={i}>
                <strong>{f.title ?? f.type ?? "สิ่งที่พบ"}</strong>
                {f.severity && <span className="chip chip-warn">{f.severity}</span>}
                {f.evidence && <p className="hint">{f.evidence}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

export function Results({ focusId }: { focusId?: string }) {
  const { data, error, loading } = usePolling(() => api.jobs("succeeded"), 30_000);
  return (
    <>
      <PageTitle title="ผลลัพธ์" sub="ให้ Claude ดึงผลด้วย forge_get_result เมื่อพร้อม" />
      {error && <Notice tone="bad">{error}</Notice>}
      {loading && !data ? <Loading /> : data && data.length === 0 ? (
        <Empty>ยังไม่มีงานที่สำเร็จ ผลลัพธ์จะมาอยู่ที่นี่เมื่องานจบ</Empty>
      ) : (
        data?.map((job) => <ResultCard key={job.id} job={job} open={job.id === focusId} />)
      )}
    </>
  );
}
