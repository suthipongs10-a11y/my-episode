import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, call } from "../api";
import { STATUS_LABEL, timeAgo, usd, usdRange } from "../format";
import { usePolling } from "../hooks";
import type { Estimate, FieldErrorView, Job } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";
import { takeHandoff } from "../media/handoff";

/**
 * SEO audit: crawl a site, measure PageSpeed, and get a written report with
 * on-page fixes and an off-page / backlink plan. The exact worst-case price
 * comes from the server's estimate.
 */

const TYPE = "seo.audit";

interface EstimateResult { valid: boolean; errors: FieldErrorView[]; estimate: Estimate | null }

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
/** Micro-dollars rounded up to whole cents: the ceiling shown is the ceiling sent. */
const upToCent = (micro: number) => Math.ceil(micro / 10_000) * 10_000;
/** Hand-off params are untyped sessionStorage content: keep only what has the expected shape. */
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const lineList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean).join("\n") : str(v, 4000));

function OrderForm({ repo, onCreated }: { repo: string; onCreated: () => void }) {
  // A draft from the order page, taken once on load.
  const [handoff] = useState(() => takeHandoff(TYPE));
  const [url, setUrl] = useState(() => str(handoff?.params.url, 2000).trim());
  const [maxPages, setMaxPages] = useState(25);
  const [business, setBusiness] = useState(() => str(handoff?.params.business, 2000));
  const [keywords, setKeywords] = useState(() => lineList(handoff?.params.keywords));
  const [competitors, setCompetitors] = useState("");
  const [language, setLanguage] = useState<"th" | "en">("th");
  const [pagespeed, setPagespeed] = useState(true);
  const [depth, setDepth] = useState<"standard" | "deep">("standard");
  const [title, setTitle] = useState(() => str(handoff?.title, 200));
  const [save, setSave] = useState(false);
  const [est, setEst] = useState<EstimateResult | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const order = useMemo(() => {
    const kw = lines(keywords);
    const comp = lines(competitors);
    let host = url.trim();
    try { host = new URL(url.trim()).hostname; } catch { /* keep text */ }
    return {
      type: TYPE,
      title: title.trim() || `ตรวจ SEO ${host || "เว็บไซต์"}`,
      repo,
      ref: "main",
      requested_by: "forge-app",
      max_cost_usd: 0,
      params: {
        url: url.trim(),
        max_pages: maxPages,
        language, pagespeed, depth,
        ...(business.trim() ? { business: business.trim() } : {}),
        ...(kw.length ? { keywords: kw } : {}),
        ...(comp.length ? { competitors: comp } : {}),
        ...(save ? { save_to_repo: true } : {}),
      },
    };
  }, [url, maxPages, business, keywords, competitors, language, pagespeed, depth, title, save, repo]);

  const kwCount = lines(keywords).length;
  const compCount = lines(competitors).length;
  const problem = !url.trim() ? "ใส่ที่อยู่เว็บไซต์ก่อน"
    : !/^https?:\/\//i.test(url.trim()) ? "ที่อยู่ต้องขึ้นต้นด้วย http:// หรือ https://"
    : maxPages < 1 || maxPages > 50 ? "จำนวนหน้าต้องอยู่ระหว่าง 1 ถึง 50"
    : kwCount > 20 ? "คีย์เวิร์ดได้ไม่เกิน 20 รายการ"
    : compCount > 5 ? "คู่แข่งได้ไม่เกิน 5 เว็บ"
    : business.length > 2000 ? "คำอธิบายธุรกิจยาวเกิน 2,000 ตัวอักษร"
    : null;

  const orderJson = JSON.stringify(order);
  useEffect(() => {
    setConfirming(false);
    if (problem) { setEst(null); return; }
    const mine = ++seq.current;
    setEstimating(true);
    const t = setTimeout(() => {
      call<EstimateResult>("POST", "/orders/estimate", { order }).then(
        (r) => { if (mine === seq.current) { setEst(r); setEstimating(false); setError(null); } },
        (e: unknown) => { if (mine === seq.current) { setEst(null); setEstimating(false); setError(e instanceof ApiError ? e.message : "คำนวณราคาไม่สำเร็จ"); } },
      );
    }, 500);
    return () => clearTimeout(t);
  }, [orderJson, problem]);

  const blocked = problem ?? (estimating || !est ? "กำลังคำนวณราคา…"
    : !est.valid ? `ใบสั่งไม่ถูกต้อง: ${est.errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join("; ")}`
    : !est.estimate ? "คำนวณราคาไม่ได้" : null);
  // The ceiling is the worst case rounded up to whole cents, so what the owner confirms is exactly what is sent.
  const ceiling = est?.estimate ? upToCent(est.estimate.max_micro) : null;
  const worst = est?.estimate && ceiling !== null ? usdRange(Math.min(est.estimate.min_micro, ceiling), ceiling) : null;

  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      // The job's ceiling is the worst case shown; a 0 ceiling would refuse every Claude call.
      await call<{ job: Job }>("POST", "/orders/run", { order, cap_usd: ceiling! / 1_000_000 });
      setConfirming(false);
      onCreated();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สั่งงานไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>สั่งตรวจ SEO</h2>
      <p className="hint">ระบบเข้าไปอ่านเว็บไซต์ (เฉพาะโดเมนเดียวกัน ตาม robots.txt) วัดความเร็วด้วย PageSpeed ฟรี แล้วให้ Claude เขียนรายงานวิธีแก้ทีละหน้า วิธีแก้ด้านเทคนิค และแผนหาแบ็กลิงก์ พร้อมค้นเว็บหาแหล่งที่ทำได้จริง ใช้เวลาประมาณหนึ่งชั่วโมงขึ้นไป</p>

      <label className="field">
        <span>ที่อยู่เว็บไซต์</span>
        <input type="url" inputMode="url" placeholder="https://www.example.com/" value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <div className="field-row">
        <label className="field">
          <span>จำนวนหน้าสูงสุด (1-50)</span>
          <input type="number" min={1} max={50} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
        </label>
        <label className="field">
          <span>ภาษาของรายงาน</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value as "th" | "en")}>
            <option value="th">ไทย</option>
            <option value="en">อังกฤษ</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span>เว็บนี้คืออะไร (ไม่บังคับ)</span>
        <textarea rows={3} maxLength={2000} value={business} onChange={(e) => setBusiness(e.target.value)} placeholder="ธุรกิจอะไร ลูกค้าคือใคร ขายที่ไหน เป้าหมายคืออะไร" />
      </label>
      <label className="field">
        <span>คีย์เวิร์ดเป้าหมาย บรรทัดละหนึ่งคำ ({kwCount}/20)</span>
        <textarea rows={4} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder={"รองเท้าวิ่ง\nซื้อรองเท้าออนไลน์"} />
      </label>
      <label className="field">
        <span>คู่แข่ง บรรทัดละหนึ่งเว็บ ({compCount}/5)</span>
        <textarea rows={3} value={competitors} onChange={(e) => setCompetitors(e.target.value)} placeholder={"rival.co.th\nhttps://another.com"} />
      </label>
      <p className="hint">คู่แข่งไม่ถูกเข้าไปอ่าน ระบบแค่ส่งชื่อให้ผู้วิจัยค้นหาแหล่งแบ็กลิงก์</p>

      <div className="field-row">
        <label className="field">
          <span>ความลึก</span>
          <select value={depth} onChange={(e) => setDepth(e.target.value as "standard" | "deep")}>
            <option value="standard">มาตรฐาน</option>
            <option value="deep">ลึก (ค้นเว็บมากขึ้น เขียนรายงานด้วยโมเดลแรงขึ้น)</option>
          </select>
        </label>
        <label className="field">
          <span>ชื่องาน (ไม่บังคับ)</span>
          <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={pagespeed} onChange={(e) => setPagespeed(e.target.checked)} />
        <span>วัด PageSpeed (หน้าแรกกับอีกหนึ่งหน้า มือถือและเดสก์ท็อป ฟรี)</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        <span>บันทึกรายงานลง repo ของเกมด้วย (กิ่ง forge/ แยก ไม่แตะ main)</span>
      </label>

      <dl className="rows seo-rows">
        <div className="row"><dt><strong>ราคาสูงสุดจากเซิร์ฟเวอร์</strong></dt><dd><strong>{worst ?? (estimating ? "กำลังคำนวณ…" : "-")}</strong></dd></div>
      </dl>
      <p className="hint">ราคาสูงสุดคำนวณจากกรณีเลวร้ายที่สุดของจำนวนหน้าที่เลือก และเป็นเพดานของงานนี้ด้วย การอ่านเว็บและ PageSpeed ไม่เสียเงิน</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {blocked && url.trim() !== "" && <p className="field-error">{blocked}</p>}

      {confirming && !blocked ? (
        <div className="seo-confirm">
          <Notice tone="warn">ยืนยันตรวจ SEO สูงสุด {maxPages} หน้า ใช้งบ Claude ไม่เกิน {worst}{save ? " และบันทึกลง repo" : ""}</Notice>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "กำลังสั่งงาน…" : "ยืนยัน เริ่มตรวจ"}</button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!!blocked} onClick={() => setConfirming(true)}>
            {worst && !blocked ? `สั่งตรวจ (สูงสุด ${usd(ceiling!)})` : "สั่งตรวจ"}
          </button>
        </div>
      )}
    </section>
  );
}

/** Where a job that has no report yet stands, for the line shown in place of the report link. */
export function jobState(job: Job): string {
  if (job.status === "proposed") return "รออนุมัติ รายงานจะอ่านได้เมื่องานจบ";
  if (job.status === "approved" || job.status === "running") return `${STATUS_LABEL[job.status]} รายงานจะอ่านได้เมื่องานจบ`;
  return `${STATUS_LABEL[job.status] ?? job.status} งานนี้ไม่มีรายงานให้อ่าน`;
}

function SeoJob({ job }: { job: Job }) {
  const p = job.params as { url?: string; max_pages?: number; depth?: string };
  return (
    <article className="card">
      <div className="card-head">
        <h2>{job.title}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">สั่งเมื่อ{timeAgo(job.proposed_at)} · {p.url ?? ""} · สูงสุด {p.max_pages ?? 25} หน้า{p.depth === "deep" ? " · ลึก" : ""}{job.progress?.note ? ` · ${job.progress.note}` : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {job.result?.summary && <p className="summary">{job.result.summary}</p>}
      {job.status === "succeeded"
        ? <div className="actions"><a className="btn" href={`#/results/${job.id}`}>อ่านรายงาน</a></div>
        : <p className="hint job-state">{jobState(job)}</p>}
    </article>
  );
}

export function Seo() {
  const [repo, setRepo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const jobs = usePolling(() => api.jobs().then((all) => all.filter((j) => j.type === TYPE)), 20_000);

  useEffect(() => {
    api.settings().then(
      (s) => setRepo(s.settings.allowed_repos[0] ?? ""),
      (e: unknown) => setError(e instanceof ApiError ? e.message : "โหลดการตั้งค่าไม่สำเร็จ"),
    );
  }, []);

  return (
    <>
      <PageTitle title="วิเคราะห์ SEO" sub="ตรวจเว็บไซต์ทั้งเว็บ วิธีแก้ทีละหน้า และแผนแบ็กลิงก์" />
      {error && <Notice tone="bad">{error}</Notice>}
      {repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <OrderForm repo={repo} onCreated={jobs.reload} />}
      <h2 className="section">งานตรวจ SEO ล่าสุด</h2>
      {jobs.error && <Notice tone="bad">{jobs.error}</Notice>}
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีงานตรวจ SEO</Empty>
        : jobs.data?.slice(0, 20).map((j) => <SeoJob key={j.id} job={j} />)}
    </>
  );
}
