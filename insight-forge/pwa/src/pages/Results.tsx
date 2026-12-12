import { useState } from "react";
import { ApiError, api } from "../api";
import { timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { Job, JobOutputs } from "../types";
import { Empty, Loading, Notice, PageTitle, Row } from "../ui";

const ITEM_STATUS: Record<string, string> = {
  ok: "สมบูรณ์",
  truncated: "ถูกตัดเพราะยาวเกินกำหนด",
  refused: "โมเดลปฏิเสธ",
  errored: "ผิดพลาด",
  expired: "หมดเวลา",
  canceled: "ถูกยกเลิก",
  paused: "ค้นข้อมูลไม่จบ คำตอบอาจไม่ครบ",
  missing: "ไม่มีผลกลับมา",
};

function Outputs({ jobId }: { jobId: string }) {
  const [outputs, setOutputs] = useState<JobOutputs | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "empty" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setState("loading");
    try {
      const data = await api.outputs(jobId);
      setOutputs(data);
      setState(data ? "idle" : "empty");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "โหลดคำตอบไม่สำเร็จ ลองใหม่อีกครั้ง");
      setState("error");
    }
  };

  if (outputs) {
    return (
      <div className="outputs">
        {outputs.items.map((item) => (
          <details key={item.id} open={item.id === "_summary"} className={item.id === "_summary" ? "summary-item" : undefined}>
            <summary>
              {item.id === "_summary" ? "สรุปรวม" : item.id}
              {item.status !== "ok" && <span className="chip chip-warn">{ITEM_STATUS[item.status] ?? item.status}</span>}
            </summary>
            {item.text ? <pre>{item.text}</pre> : <p className="hint">ไม่มีข้อความ{item.note ? ` (${item.note})` : ""}</p>}
            {item.search_errors && item.search_errors.length > 0 && (
              <p className="hint">การค้นเว็บมีข้อผิดพลาด: {[...new Set(item.search_errors)].join(", ")}</p>
            )}
            {item.sources && item.sources.length > 0 && (
              <>
                <p className="hint">แหล่งข้อมูลที่อ้างถึง ({item.sources.length})</p>
                <ul className="files">
                  {item.sources.map((u) => (
                    <li key={u}><a href={u} target="_blank" rel="noreferrer noopener">{u}</a></li>
                  ))}
                </ul>
              </>
            )}
          </details>
        ))}
      </div>
    );
  }
  if (state === "empty") return <p className="hint">งานนี้ไม่มีคำตอบรายชิ้นให้อ่าน</p>;
  return (
    <>
      {state === "error" && <Notice tone="bad">{error}</Notice>}
      <div className="actions">
        <button className="btn" disabled={state === "loading"} onClick={load}>{state === "loading" ? "กำลังโหลด…" : "อ่านสรุปและคำตอบรายชิ้น"}</button>
      </div>
    </>
  );
}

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
      <Outputs jobId={job.id} />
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
