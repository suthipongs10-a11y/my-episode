import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { externalCost, hoursLeft, MODEL_LABEL, timeAgo, usd, usdRange } from "../format";
import { usePolling } from "../hooks";
import type { Job } from "../types";
import { Empty, Loading, Notice, PageTitle, Row } from "../ui";

function PendingCard({ job, focused, onDone }: { job: Job; focused: boolean; onDone: (message: string) => void }) {
  const [cap, setCap] = useState((job.cap_micro / 1_000_000).toString());
  const [step, setStep] = useState<"idle" | "confirm-approve" | "confirm-reject" | "busy">("idle");
  const [error, setError] = useState<string | null>(null);

  const capNumber = Number(cap);
  const capValid = cap.trim() !== "" && Number.isFinite(capNumber) && capNumber >= 0;
  const belowEstimate = capValid && capNumber * 1_000_000 < job.est_max_micro;

  const run = async (action: () => Promise<Job>, done: string) => {
    setStep("busy");
    setError(null);
    try {
      await action();
      onDone(done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง");
      setStep("idle");
    }
  };

  const models = job.estimate.models.length > 0 ? job.estimate.models.map((m) => MODEL_LABEL[m] ?? m).join(", ") : "ไม่เรียกโมเดล";

  return (
    <article className={`card ${focused ? "card-focus" : ""}`} id={`job-${job.id}`}>
      <h2>{job.title}</h2>
      <dl className="rows">
        <Row label="ประเภท">{job.type}</Row>
        <Row label="ผู้เสนอ">{job.requested_by} · {timeAgo(job.proposed_at)}</Row>
        <Row label="โมเดล">{models}</Row>
        <Row label="จำนวนคำขอ">{job.estimate.requests.toLocaleString("th-TH")}</Row>
        <Row label="ราคาประเมิน">{usdRange(job.est_min_micro, job.est_max_micro)}</Row>
        {(job.estimate.external ?? []).length > 0 && (
          <Row label="บริการภายนอก">
            {job.estimate.external!.map((e) => <span key={e.service} className="ext-cost">{externalCost(e)}</span>)}
            <span className="hint"> เป็นเพดานของงานนี้ด้วย ไม่นับในงบ Claude</span>
          </Row>
        )}
        <Row label="เพดานที่ผู้เสนอขอ">{usd(job.requested_cap_micro)}</Row>
        <Row label="repo">{job.repo} @ {job.ref}</Row>
        <Row label="ไฟล์ที่จะเขียน">
          {job.writes_to.length > 0 ? job.writes_to.map((p) => <code key={p}>{p}</code>) : "ไม่เขียนไฟล์"}
          <span className="hint"> บนกิ่ง <code>{job.branch}</code></span>
        </Row>
      </dl>
      <details>
        <summary>พารามิเตอร์ของงาน</summary>
        <pre>{JSON.stringify(job.params, null, 2)}</pre>
      </details>

      <label className="field">
        <span>เพดานงบของงานนี้ (USD)</span>
        <input
          type="number" inputMode="decimal" min="0" step="0.01" value={cap}
          onChange={(e) => { setCap(e.target.value); setStep("idle"); }}
          aria-invalid={!capValid}
        />
      </label>
      {!capValid && <p className="field-error">กรอกเพดานเป็นตัวเลขตั้งแต่ 0 ขึ้นไป</p>}
      {belowEstimate && <p className="hint">เพดานต่ำกว่าราคาประเมินสูงสุด งานอาจหยุดกลางทางเมื่อถึงเพดาน</p>}
      <p className="hint">ข้อเสนอนี้หมดอายุในอีก {hoursLeft(job.proposed_at)} ชั่วโมง</p>
      {error && <Notice tone="bad">{error}</Notice>}

      <div className="actions">
        {step === "confirm-reject" ? (
          <>
            <button className="btn" onClick={() => setStep("idle")}>ย้อนกลับ</button>
            <button className="btn btn-danger" onClick={() => run(() => api.reject(job.id), "ปฏิเสธงานแล้ว")}>ยืนยันปฏิเสธ</button>
          </>
        ) : step === "confirm-approve" ? (
          <>
            <button className="btn" onClick={() => setStep("idle")}>ย้อนกลับ</button>
            <button className="btn btn-primary" onClick={() => run(() => api.approve(job.id, capNumber), "อนุมัติแล้ว งานเริ่มรัน")}>
              ยืนยัน เพดาน {usd(Math.round(capNumber * 1_000_000))}
            </button>
          </>
        ) : (
          <>
            <button className="btn" disabled={step === "busy"} onClick={() => setStep("confirm-reject")}>ปฏิเสธ</button>
            <button className="btn btn-primary" disabled={step === "busy" || !capValid} onClick={() => setStep("confirm-approve")}>
              {step === "busy" ? "กำลังส่ง…" : "อนุมัติ"}
            </button>
          </>
        )}
      </div>
    </article>
  );
}

export function Pending({ focusId }: { focusId?: string }) {
  const { data, error, loading, reload } = usePolling(() => api.jobs("proposed"));
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    if (focusId && data) document.getElementById(`job-${focusId}`)?.scrollIntoView({ block: "start" });
  }, [focusId, data === null]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageTitle title="รออนุมัติ" sub="เงินจะไม่ออกจนกว่าจะกดอนุมัติ" />
      {flash && <Notice tone="ok">{flash}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {loading && !data ? <Loading /> : data && data.length === 0 ? (
        <Empty>ไม่มีงานรออนุมัติ เมื่อ Claude เสนองานใหม่ งานจะมาอยู่ที่นี่</Empty>
      ) : (
        data?.map((job) => (
          <PendingCard key={job.id} job={job} focused={job.id === focusId} onDone={(m) => { setFlash(m); reload(); }} />
        ))
      )}
    </>
  );
}
