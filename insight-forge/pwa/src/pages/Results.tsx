import { useState } from "react";
import { ApiError, api } from "../api";
import { timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { Job, JobOutputs } from "../types";
import { Empty, Loading, Notice, PageTitle, Row } from "../ui";
import { DownloadAll, MediaItem } from "../media/Gallery";
import { Markdown } from "../media/Markdown";

const ITEM_STATUS: Record<string, string> = {
  ok: "สมบูรณ์",
  truncated: "ถูกตัดเพราะยาวเกินกำหนด",
  refused: "โมเดลปฏิเสธ",
  errored: "ผิดพลาด",
  expired: "หมดเวลา",
  canceled: "ถูกยกเลิก",
  paused: "ค้นข้อมูลไม่จบ คำตอบอาจไม่ครบ",
  missing: "ไม่มีผลกลับมา",
  no_html: "ไม่ได้ไฟล์ HTML ที่สมบูรณ์",
  skipped: "ข้ามไป",
};

/**
 * A generated three.js page. It runs in a sandboxed frame with no same-origin
 * access, so its code cannot reach the Forge API or the owner's session.
 */
function ScenePreview({ jobId, id, html, shots }: { jobId: string; id: string; html: string; shots: string[] }) {
  const [open, setOpen] = useState(false);
  const last = shots[shots.length - 1];
  const download = () => {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${id}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="scene">
      {open ? (
        <iframe className="scene-frame" title={`ฉาก ${id}`} sandbox="allow-scripts" allow="fullscreen" srcDoc={html} />
      ) : last ? (
        <button className="scene-thumb" onClick={() => setOpen(true)} aria-label={`เปิดฉาก ${id} แบบ 3 มิติ`}>
          <img src={`/api/jobs/${jobId}/shots/${last}`} alt={`ภาพฉาก ${id}`} loading="lazy" />
        </button>
      ) : null}
      <div className="actions">
        <button className="btn btn-small" onClick={() => setOpen((v) => !v)}>{open ? "ปิดแบบ 3 มิติ" : "ดูแบบ 3 มิติ"}</button>
        <button className="btn btn-small" onClick={download}>ดาวน์โหลด HTML</button>
      </div>
      {shots.length > 1 && <p className="hint">ผ่านการตรวจด้วยภาพ {shots.length - 1} รอบ</p>}
      <details>
        <summary>ดูโค้ด</summary>
        <pre>{html}</pre>
      </details>
    </div>
  );
}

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
        <DownloadAll jobId={jobId} outputs={outputs} />
        {outputs.items.map((item) => (
          <details key={item.id} open={item.id === "_summary"} className={item.id === "_summary" ? "summary-item" : undefined}>
            <summary>
              {item.id === "_summary" ? "สรุปรวม" : item.id}
              {item.status !== "ok" && <span className="chip chip-warn">{ITEM_STATUS[item.status] ?? item.status}</span>}
            </summary>
            {(item.format === "image" || item.format === "audio" || item.format === "model") ? (
              <>
                <MediaItem item={item} />
                {item.text && <p className="media-text">{item.text}</p>}
                {item.note && <p className="hint">{item.note}</p>}
              </>
            ) : item.format === "sprite"
              ? <div className="actions"><a className="btn btn-primary" href={`#/studio/${jobId}`}>เปิดสตูดิโอสไปรต์</a></div>
              : item.format === "html" && item.text
              ? <ScenePreview jobId={jobId} id={item.id} html={item.text} shots={item.shots ?? []} />
              : item.text && item.format === "markdown" ? <Markdown text={item.text} />
              : item.text ? <pre>{item.text}</pre> : <p className="hint">ไม่มีข้อความ{item.note ? ` (${item.note})` : ""}</p>}
            {item.format === "html" && item.note && <p className="hint">{item.note}</p>}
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

/** Job types whose report is a Markdown output: the card shows only its headline, the report renders below. */
const REPORT_TYPES = new Set(["trend.report", "seo.audit", "promo.kit"]);
/** Job types whose summary is model-written Markdown (the batch summary), rendered rather than shown raw. */
const MARKDOWN_SUMMARY_TYPES = new Set(["prompt.batch"]);

/** The first non-empty line, without heading marks: a report's title. */
const headline = (text: string) => text.split("\n").find((l) => l.trim() !== "")?.replace(/^[#\s]+/, "").trim() ?? "";

function Summary({ type, text }: { type: string; text: string }) {
  if (REPORT_TYPES.has(type)) {
    const h = headline(text);
    return h ? <p className="summary result-headline">{h}</p> : null;
  }
  if (MARKDOWN_SUMMARY_TYPES.has(type)) return <div className="result-summary-md"><Markdown text={text} /></div>;
  return <p className="summary">{text}</p>;
}

function ResultCard({ job, open }: { job: Job; open: boolean }) {
  const r = job.result;
  const findings = r?.findings ?? [];
  return (
    <article className={`card ${open ? "card-focus" : ""}`} id={`result-${job.id}`}>
      <h2>{job.title}</h2>
      <p className="hint">{job.type} · จบ{job.finished_at ? timeAgo(job.finished_at) : ""} · ใช้จริง {usd(job.spent_micro)}</p>
      {r?.summary && <Summary type={job.type} text={r.summary} />}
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
