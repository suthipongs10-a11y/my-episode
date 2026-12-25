import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, call } from "../api";
import { timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { FieldErrorView, Job, OrderEstimate } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";

/**
 * Trend report: many web-search research angles on games and apps, then one
 * Thai report with an opportunity table. The price shown is the Worker's exact
 * worst case, which is also the job's ceiling.
 */

const TYPE = "trend.report";
const MAX_FOCUS = 2000;
const MAX_TOPICS = 10;
const MAX_TOPIC_CHARS = 200;
const MAX_REGIONS = 6;

const DOMAINS: [string, string][] = [["games", "เกม"], ["apps", "แอปและเว็บ"]];
const REGIONS: [string, string][] = [
  ["global", "ทั่วโลก"], ["TH", "ไทย"], ["SEA", "เอเชียตะวันออกเฉียงใต้"], ["CN", "จีน"], ["JP", "ญี่ปุ่น"], ["KR", "เกาหลีใต้"],
  ["US", "สหรัฐฯ"], ["EU", "ยุโรป"], ["IN", "อินเดีย"], ["LATAM", "ลาตินอเมริกา"], ["MENA", "ตะวันออกกลางและแอฟริกาเหนือ"],
];
const PLATFORMS: [string, string][] = [["mobile", "มือถือ"], ["pc", "พีซี"], ["console", "คอนโซล"], ["web", "เว็บ"]];
const HORIZONS: [string, string][] = [["now", "ตอนนี้"], ["6m", "6 เดือน"], ["12m", "12 เดือน"], ["24m", "24 เดือน"]];
const FOCUS_PLACEHOLDER = "เช่น ทีม 3 คน มีโปรแกรมเมอร์ 2 ศิลปิน 1 งบเริ่มต้นไม่เกิน 200,000 บาท ทำเกมกำลังภายในอยู่ ชอบแนว RPG และเกมเก็บสะสม อยากหาผลิตภัณฑ์เว็บหรือแอปเสริมที่ทำเสร็จใน 3 เดือน";

interface EstimateResult { valid: boolean; errors: FieldErrorView[]; estimate: OrderEstimate["estimate"] | null }

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

function Checks({ options, value, onChange, max }: { options: [string, string][]; value: string[]; onChange: (v: string[]) => void; max?: number }) {
  return (
    <div className="trend-checks">
      {options.map(([v, label]) => (
        <label key={v} className="check trend-check">
          <input type="checkbox" checked={value.includes(v)} disabled={!value.includes(v) && max !== undefined && value.length >= max} onChange={() => onChange(toggle(value, v))} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

function OrderForm({ repo, onCreated }: { repo: string; onCreated: () => void }) {
  const [title, setTitle] = useState("");
  const [domains, setDomains] = useState<string[]>(["games", "apps"]);
  const [regions, setRegions] = useState<string[]>(["global", "TH", "SEA"]);
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [horizons, setHorizons] = useState<string[]>(["now", "12m"]);
  const [focus, setFocus] = useState("");
  const [topicText, setTopicText] = useState("");
  const [depth, setDepth] = useState<"standard" | "deep">("standard");
  const [save, setSave] = useState(false);
  const [est, setEst] = useState<EstimateResult | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const topics = useMemo(() => topicText.split(/\r?\n/).map((t) => t.trim()).filter(Boolean), [topicText]);
  const order = useMemo(() => ({
    type: TYPE,
    title: title.trim() || `รายงานเทรนด์ ${domains.map((d) => (d === "games" ? "เกม" : "แอป")).join("และ")}`,
    repo,
    ref: "main",
    requested_by: "forge-app",
    max_cost_usd: 0,
    params: {
      domains, regions, horizons, depth,
      ...(platforms.length > 0 ? { platforms } : {}),
      ...(focus.trim() ? { focus } : {}),
      ...(topics.length > 0 ? { topics } : {}),
      ...(save ? { save_to_repo: true } : {}),
    },
  }), [title, domains, regions, platforms, horizons, focus, topics, depth, save, repo]);

  const problem = domains.length === 0 ? "เลือกอย่างน้อยหนึ่งหัวข้อ (เกมหรือแอป)"
    : regions.length === 0 ? "เลือกตลาดอย่างน้อยหนึ่งแห่ง"
    : horizons.length === 0 ? "เลือกช่วงเวลาอย่างน้อยหนึ่งช่วง"
    : focus.length > MAX_FOCUS ? `เล่าสถานการณ์ได้ไม่เกิน ${MAX_FOCUS} ตัวอักษร`
    : topics.length > MAX_TOPICS ? `หัวข้อเพิ่มเติมได้สูงสุด ${MAX_TOPICS} หัวข้อ`
    : topics.some((t) => t.length > MAX_TOPIC_CHARS) ? `แต่ละหัวข้อยาวได้ไม่เกิน ${MAX_TOPIC_CHARS} ตัวอักษร`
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

  const worst = est?.estimate?.max_micro ?? null;
  const blocked = problem ?? (estimating || !est ? "กำลังคำนวณราคา…"
    : !est.valid ? `ใบสั่งไม่ถูกต้อง: ${est.errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join("; ")}`
    : null);

  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      await call<{ job: Job }>("POST", "/orders/run", { order, cap_usd: 0 });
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
      <h2>สั่งรายงานเทรนด์</h2>
      <p className="hint">ค้นเว็บหลายมุมพร้อมกัน (แนวที่กำลังขึ้นและลง อันดับร้านค้า การหารายได้ ตลาดแต่ละประเทศ ช่องว่างที่ยังไม่มีใครทำ) แล้วสรุปเป็นรายงานภาษาไทยเดียว มีตารางให้คะแนนโอกาสและสิ่งที่ควรลงมือก่อน ใช้เวลาไม่เกินราวหนึ่งชั่วโมง</p>
      <p className="hint">ทำเป็นรายงานทุกวันได้ด้วยตัวเลือก "หรือบันทึกเป็นรายงานทุกวัน" ในหน้าสั่งงาน แต่ละรอบจะเน้นสิ่งที่เปลี่ยนจากรายงานก่อนหน้า</p>

      <label className="field">
        <span>ชื่องาน (ไม่บังคับ)</span>
        <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="รายงานเทรนด์เกมและแอป" />
      </label>

      <h3 className="sub">หัวข้อ</h3>
      <Checks options={DOMAINS} value={domains} onChange={setDomains} />

      <h3 className="sub">ตลาด (เลือกได้สูงสุด {MAX_REGIONS}) · เลือกแล้ว {regions.length}</h3>
      <Checks options={REGIONS} value={regions} onChange={setRegions} max={MAX_REGIONS} />

      <h3 className="sub">แพลตฟอร์ม (ไม่เลือก = ทุกแพลตฟอร์ม)</h3>
      <Checks options={PLATFORMS} value={platforms} onChange={setPlatforms} />

      <h3 className="sub">ช่วงเวลาที่อยากรู้</h3>
      <Checks options={HORIZONS} value={horizons} onChange={setHorizons} />

      <label className="field">
        <span>สถานการณ์ของทีมคุณ</span>
        <textarea rows={5} value={focus} maxLength={MAX_FOCUS} onChange={(e) => setFocus(e.target.value)} placeholder={FOCUS_PLACEHOLDER} />
      </label>
      <p className="hint">ยิ่งเล่าละเอียด (จำนวนคน ทักษะ งบ แนวที่ชอบ ผลงานที่มี) ยิ่งแนะนำโอกาสที่ทำได้จริง · {focus.length.toLocaleString("th-TH")}/{MAX_FOCUS}</p>

      <label className="field">
        <span>หัวข้อเพิ่มเติม (หนึ่งบรรทัดต่อหนึ่งหัวข้อ สูงสุด {MAX_TOPICS})</span>
        <textarea rows={3} value={topicText} onChange={(e) => setTopicText(e.target.value)} placeholder={"เกมกำลังภายในบนมือถือ\nมินิเกมในแอปแชต\nเกม AI NPC"} />
      </label>
      {topics.length > 0 && <p className="hint">{topics.length} หัวข้อ แต่ละหัวข้อค้นแยกกัน</p>}

      <div className="field-row">
        <label className="field">
          <span>ความลึก</span>
          <select value={depth} onChange={(e) => setDepth(e.target.value as "standard" | "deep")}>
            <option value="standard">มาตรฐาน (ค้นน้อยกว่า ถูกกว่า)</option>
            <option value="deep">ลึก (ค้นมากกว่า เขียนรายงานด้วยโมเดลที่แรงกว่า)</option>
          </select>
        </label>
      </div>

      <label className="check">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        <span>บันทึกรายงานลง repo ของเกมด้วย (กิ่ง forge/ แยก ไม่แตะ main)</span>
      </label>

      <dl className="rows">
        <div className="row"><dt>จำนวนคำขอค้นคว้า</dt><dd>{est?.estimate ? `${(est.estimate.requests - 1).toLocaleString("th-TH")} เรื่อง + 1 รายงาน` : "-"}</dd></div>
        <div className="row"><dt><strong>ราคาสูงสุดจากเซิร์ฟเวอร์</strong></dt><dd><strong>{worst !== null && !problem ? usd(worst) : estimating ? "กำลังคำนวณ…" : "-"}</strong></dd></div>
      </dl>
      <p className="hint">ราคาสูงสุดคือเพดานของงานนี้ด้วย งานจะไม่ใช้เกินนี้ ส่วนใหญ่จ่ายจริงน้อยกว่านี้มาก</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {blocked && problem && <p className="field-error">{blocked}</p>}

      {confirming && worst !== null && !blocked ? (
        <div className="trend-confirm">
          <Notice tone="warn">ยืนยันสั่งรายงานเทรนด์ ใช้เงินสูงสุด {usd(worst)}{save ? " และบันทึกลง repo" : ""}</Notice>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "กำลังสั่งงาน…" : "ยืนยัน สั่งรายงาน"}</button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!!blocked} onClick={() => setConfirming(true)}>
            {worst !== null && !blocked ? `สั่งรายงาน (สูงสุด ${usd(worst)})` : "สั่งรายงาน"}
          </button>
        </div>
      )}
    </section>
  );
}

function TrendJob({ job }: { job: Job }) {
  const headline = job.result?.summary?.split("\n").find((l) => l.trim() !== "")?.replace(/^[#\s]+/, "");
  return (
    <article className="card">
      <div className="card-head">
        <h2>{job.title}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">สั่งเมื่อ{timeAgo(job.proposed_at)}{job.progress?.note ? ` · ${job.progress.note}` : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {headline && <p className="summary trend-headline">{headline}</p>}
      <div className="actions"><a className="btn" href={`#/results/${job.id}`}>อ่านรายงาน</a></div>
    </article>
  );
}

export function Trends() {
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
      <PageTitle title="รายงานเทรนด์" sub="อะไรกำลังมาแรงในเกมและแอป ตลาดไหนยังมีช่องว่าง และทีมเล็กควรทำอะไรก่อน" />
      {error && <Notice tone="bad">{error}</Notice>}
      {repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <OrderForm repo={repo} onCreated={jobs.reload} />}
      <h2 className="section">รายงานล่าสุด</h2>
      {jobs.error && <Notice tone="bad">{jobs.error}</Notice>}
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีรายงานเทรนด์</Empty>
        : jobs.data?.slice(0, 20).map((j) => <TrendJob key={j.id} job={j} />)}
    </>
  );
}
