import { useEffect, useRef, useState } from "react";
import { ApiError, api, call } from "../api";
import { timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { Estimate, FieldErrorView, Job } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";
import { jobState } from "./Seo";
import { takeHandoff } from "../media/handoff";
import {
  buildPromoParams, CALENDAR_DAYS, CHANNELS, DEFAULT_FORM, defaultStores, DELIVERABLES, isRepoPath, known, label, LANGUAGES, lines,
  MAX_FEATURE_CHARS, MAX_FEATURES, MAX_LANGUAGES, MAX_LINK_CHARS, MAX_LINKS, MAX_PATH_CHARS, MAX_PATHS, MAX_PITCH, MAX_REGIONS,
  PLATFORMS, promoItemCounts, REGIONS, STORES, type Option, type PromoForm,
} from "../media/promoOrder";

/**
 * Game promotion kit: optional web research, then ready-to-use promotion
 * material per deliverable and language, plus a Thai launch plan. The exact
 * worst-case price comes from the server's estimate.
 */

const TYPE = "promo.kit";

interface EstimateResult { valid: boolean; errors: FieldErrorView[]; estimate: Estimate | null }

/** Micro-dollars rounded up to whole cents: the ceiling shown is the ceiling sent. */
const upToCent = (micro: number) => Math.ceil(micro / 10_000) * 10_000;
/** Hand-off params are untyped sessionStorage content: keep only what has the expected shape. */
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const lineList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean).join("\n") : str(v, 4000));
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

function Checks({ options, value, onChange, max }: { options: Option[]; value: string[]; onChange: (v: string[]) => void; max?: number }) {
  const full = max !== undefined && value.length >= max;
  return (
    <div className={options.some((o) => o[2]) ? "promo-list" : "promo-checks"}>
      {options.map(([v, text, hint]) => (
        <label key={v} className="check promo-check">
          <input type="checkbox" checked={value.includes(v)} disabled={!value.includes(v) && full} onChange={() => onChange(toggle(value, v))} />
          <span>{text}{hint && <span className="hint promo-desc">{hint}</span>}</span>
        </label>
      ))}
    </div>
  );
}

function OrderForm({ repo, onCreated }: { repo: string; onCreated: () => void }) {
  // A draft from the order page, taken once on load.
  const [handoff] = useState(() => takeHandoff(TYPE));
  const draft = record(handoff?.params);
  const game = record(draft.game);
  const [name, setName] = useState(() => str(game.name, 100));
  const [pitch, setPitch] = useState(() => str(game.pitch, MAX_PITCH));
  const [genre, setGenre] = useState(() => str(game.genre, 200));
  const [features, setFeatures] = useState(() => lineList(game.features));
  const [audience, setAudience] = useState(() => str(game.audience, 1000));
  const [platforms, setPlatforms] = useState(() => known(game.platforms, PLATFORMS) ?? DEFAULT_FORM.platforms);
  const [business, setBusiness] = useState(() => str(game.business_model, 200));
  const [release, setRelease] = useState(() => str(game.release, 100));
  const [links, setLinks] = useState(() => lineList(game.links));
  const [tone, setTone] = useState(() => str(game.tone, 500));
  const [paths, setPaths] = useState(() => lineList(draft.context_paths));
  const [languages, setLanguages] = useState(() => known(draft.languages, LANGUAGES, MAX_LANGUAGES) ?? DEFAULT_FORM.languages);
  const [deliverables, setDeliverables] = useState(() => known(draft.deliverables, DELIVERABLES) ?? DEFAULT_FORM.deliverables);
  // null follows the platforms; a list is the owner's own choice.
  const [stores, setStores] = useState(() => known(draft.stores, STORES));
  const [channels, setChannels] = useState(() => known(draft.channels, CHANNELS) ?? DEFAULT_FORM.channels);
  const [days, setDays] = useState(() => CALENDAR_DAYS.find((d) => d === draft.calendar_days) ?? DEFAULT_FORM.calendarDays);
  const [videos, setVideos] = useState(() => {
    const n = draft.video_count;
    return typeof n === "number" && Number.isInteger(n) && n >= 3 && n <= 10 ? n : DEFAULT_FORM.videoCount;
  });
  const [regions, setRegions] = useState(() => known(draft.regions, REGIONS, MAX_REGIONS) ?? DEFAULT_FORM.regions);
  const [research, setResearch] = useState(() => draft.research !== false);
  const [depth, setDepth] = useState<"standard" | "deep">(() => (draft.depth === "deep" ? "deep" : "standard"));
  const [save, setSave] = useState(() => draft.save_to_repo === true);
  const [title, setTitle] = useState(() => str(handoff?.title, 200));
  const [est, setEst] = useState<EstimateResult | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const has = (d: string) => deliverables.includes(d);
  const listing = has("store_listing");
  const social = has("social_calendar") || has("community");
  const outreach = has("creator_outreach");
  const effectiveStores = stores ?? defaultStores(platforms);

  const form: PromoForm = {
    name, pitch, genre, features, audience, platforms, businessModel: business, release, links, tone, contextPaths: paths,
    languages, deliverables, stores, channels, calendarDays: days, videoCount: videos, regions, research, depth, saveToRepo: save,
  };
  const order = {
    type: TYPE,
    title: title.trim() || `ชุดโปรโมท ${name.trim() || "เกม"}`,
    repo,
    ref: "main",
    requested_by: "forge-app",
    max_cost_usd: 0,
    params: buildPromoParams(form),
  };

  const featureList = lines(features);
  const linkList = lines(links);
  const pathList = lines(paths);
  const problem = !name.trim() ? "ใส่ชื่อเกมก่อน"
    : !pitch.trim() ? "เล่าว่าเกมนี้เป็นเกมอะไรก่อน"
    : pitch.length > MAX_PITCH ? `คำอธิบายเกมยาวได้ไม่เกิน ${MAX_PITCH} ตัวอักษร`
    : platforms.length === 0 ? "เลือกแพลตฟอร์มอย่างน้อยหนึ่งอย่าง"
    : featureList.length > MAX_FEATURES ? `จุดเด่นได้ไม่เกิน ${MAX_FEATURES} ข้อ`
    : featureList.some((f) => f.length > MAX_FEATURE_CHARS) ? `จุดเด่นแต่ละข้อยาวได้ไม่เกิน ${MAX_FEATURE_CHARS} ตัวอักษร`
    : linkList.length > MAX_LINKS ? `ลิงก์ได้ไม่เกิน ${MAX_LINKS} รายการ`
    : linkList.some((l) => !/^https?:\/\//i.test(l) || l.length > MAX_LINK_CHARS) ? `ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https:// และยาวไม่เกิน ${MAX_LINK_CHARS} ตัวอักษร`
    : pathList.length > MAX_PATHS ? `ไฟล์ข้อมูลเกมได้ไม่เกิน ${MAX_PATHS} ไฟล์`
    : pathList.some((p) => !isRepoPath(p)) ? `เส้นทางไฟล์ต้องเป็นแบบภายใน repo เช่น docs/GDD.md (ไม่ขึ้นต้นด้วย / ไม่มี \\ หรือส่วนที่ว่าง . หรือ .. และยาวไม่เกิน ${MAX_PATH_CHARS} ตัวอักษร)`
    : languages.length === 0 ? "เลือกภาษาอย่างน้อยหนึ่งภาษา"
    : deliverables.length === 0 ? "เลือกสิ่งที่ต้องการอย่างน้อยหนึ่งอย่าง"
    : listing && effectiveStores.length === 0 ? "เลือกร้านค้าอย่างน้อยหนึ่งแห่ง"
    : social && channels.length === 0 ? "เลือกช่องทางโซเชียลอย่างน้อยหนึ่งช่องทาง"
    : has("video_scripts") && (!Number.isInteger(videos) || videos < 3 || videos > 10) ? "จำนวนวิดีโอต้องอยู่ระหว่าง 3 ถึง 10"
    : outreach && regions.length === 0 ? "เลือกตลาดอย่างน้อยหนึ่งแห่ง"
    : null;

  const counts = promoItemCounts(form);

  const orderJson = JSON.stringify(order);
  useEffect(() => {
    setConfirming(false);
    // A newer order makes any estimate still in flight stale.
    const mine = ++seq.current;
    if (problem) { setEst(null); setEstimating(false); setError(null); return; }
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
  const ceiling = !problem && est?.estimate ? upToCent(est.estimate.max_micro) : null;

  const submit = async () => {
    if (blocked || ceiling === null) return;
    setBusy(true);
    setError(null);
    try {
      // The job's ceiling is the worst case shown; a 0 ceiling would refuse every Claude call.
      await call<{ job: Job }>("POST", "/orders/run", { order, cap_usd: ceiling / 1_000_000 });
      setConfirming(false);
      onCreated();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สั่งงานไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  };

  // A missing field is worth naming only once the owner has started the form.
  const showReason = blocked && (problem ? name.trim() !== "" || pitch.trim() !== "" : !estimating && est !== null);

  return (
    <section className="card">
      <h2>สั่งชุดโปรโมทเกม</h2>
      <p className="hint">Claude เขียนสื่อโปรโมทของเกมให้พร้อมใช้ในแต่ละภาษา และสรุปแผนเปิดตัวเป็นภาษาไทย ถ้าเปิดการค้นคว้า ระบบจะค้นเว็บดูเกมคู่แข่งและคำที่ผู้เล่นค้นก่อนเขียน</p>

      <h3 className="sub">ข้อมูลเกม</h3>
      <label className="field">
        <span>ชื่อเกม</span>
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>เกมนี้คืออะไร</span>
        <textarea rows={6} maxLength={MAX_PITCH} value={pitch} onChange={(e) => setPitch(e.target.value)} placeholder="เป็นเกมอะไร ฉากและเนื้อเรื่องเป็นอย่างไร ผู้เล่นทำอะไรวนไปในแต่ละรอบ" />
      </label>
      <p className="hint">{pitch.length.toLocaleString("th-TH")}/{MAX_PITCH}</p>
      <label className="field">
        <span>แนวเกม (ไม่บังคับ)</span>
        <input value={genre} maxLength={200} onChange={(e) => setGenre(e.target.value)} placeholder="เช่น RPG กำลังภายใน เก็บสะสมตัวละคร" />
      </label>
      <label className="field">
        <span>จุดเด่น บรรทัดละหนึ่งข้อ ({featureList.length}/{MAX_FEATURES})</span>
        <textarea rows={4} value={features} onChange={(e) => setFeatures(e.target.value)} placeholder={"ระบบวิชาต่อสู้ผสมได้เอง\nเล่นกับเพื่อนแบบเรียลไทม์"} />
      </label>
      <label className="field">
        <span>กลุ่มผู้เล่น (ไม่บังคับ)</span>
        <textarea rows={2} maxLength={1000} value={audience} onChange={(e) => setAudience(e.target.value)} />
      </label>
      <h3 className="sub">แพลตฟอร์ม</h3>
      <Checks options={PLATFORMS} value={platforms} onChange={setPlatforms} />
      <div className="field-row">
        <label className="field">
          <span>การหารายได้</span>
          <input value={business} maxLength={200} onChange={(e) => setBusiness(e.target.value)} placeholder="เช่น ฟรี มีซื้อในเกม" />
        </label>
        <label className="field">
          <span>กำหนดเปิดตัว</span>
          <input value={release} maxLength={100} onChange={(e) => setRelease(e.target.value)} placeholder="เช่น ไตรมาส 2" />
        </label>
      </div>
      <label className="field">
        <span>ลิงก์ของเกม บรรทัดละหนึ่งลิงก์ ({linkList.length}/{MAX_LINKS})</span>
        <textarea rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://example.com/" />
      </label>
      <p className="hint">ลิงก์ถูกใส่ในสื่อเป็นข้อความเท่านั้น ระบบไม่เข้าไปอ่าน</p>
      <label className="field">
        <span>น้ำเสียงของแบรนด์ (ไม่บังคับ)</span>
        <input value={tone} maxLength={500} onChange={(e) => setTone(e.target.value)} placeholder="เช่น สนุก เป็นกันเอง ไม่โอ้อวด" />
      </label>
      <label className="field">
        <span>ไฟล์ข้อมูลเกมใน repo บรรทัดละหนึ่งไฟล์ ({pathList.length}/{MAX_PATHS})</span>
        <textarea rows={2} value={paths} onChange={(e) => setPaths(e.target.value)} placeholder="docs/GDD.md" autoCapitalize="off" spellCheck={false} />
      </label>
      <p className="hint">อ่านจาก {repo} (ไฟล์ต้องมีอยู่บนกิ่ง main) เป็นข้อมูลประกอบเท่านั้น ไฟล์ละไม่เกิน 40,000 ตัวอักษร</p>

      <h3 className="sub">ภาษา (เลือกได้สูงสุด {MAX_LANGUAGES}) · เลือกแล้ว {languages.length}</h3>
      <Checks options={LANGUAGES} value={languages} onChange={setLanguages} max={MAX_LANGUAGES} />
      {languages[0] && <p className="hint">ภาษาแรกที่เลือกคือ{label(LANGUAGES, languages[0])} ใช้กับสคริปต์เทรลเลอร์และชุดติดต่อครีเอเตอร์</p>}

      <h3 className="sub">สิ่งที่ต้องการ</h3>
      <Checks options={DELIVERABLES} value={deliverables} onChange={setDeliverables} />

      {listing && (
        <>
          <h3 className="sub">ร้านค้า</h3>
          <p className="hint">ค่าเริ่มต้นตามแพลตฟอร์ม: {defaultStores(platforms).map((s) => label(STORES, s)).join(", ") || "ไม่มี เลือกเอง"}</p>
          <Checks options={STORES} value={effectiveStores} onChange={setStores} />
          {stores && <div className="actions"><button type="button" className="btn btn-small" onClick={() => setStores(null)}>ใช้ค่าเริ่มต้นตามแพลตฟอร์ม</button></div>}
        </>
      )}
      {social && (
        <>
          <h3 className="sub">ช่องทางโซเชียล</h3>
          <Checks options={CHANNELS} value={channels} onChange={setChannels} />
        </>
      )}
      {(has("social_calendar") || has("video_scripts")) && (
        <div className="field-row">
          {has("social_calendar") && (
            <label className="field">
              <span>ปฏิทินกี่วัน</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {CALENDAR_DAYS.map((d) => <option key={d} value={d}>{d} วัน</option>)}
              </select>
            </label>
          )}
          {has("video_scripts") && (
            <label className="field">
              <span>จำนวนวิดีโอสั้น (3-10)</span>
              <input type="number" inputMode="numeric" min={3} max={10} value={videos} onChange={(e) => setVideos(Number(e.target.value))} />
            </label>
          )}
        </div>
      )}
      {outreach && (
        <>
          <h3 className="sub">ตลาดที่จะหาครีเอเตอร์ (เลือกได้สูงสุด {MAX_REGIONS}) · เลือกแล้ว {regions.length}</h3>
          <Checks options={REGIONS} value={regions} onChange={setRegions} max={MAX_REGIONS} />
        </>
      )}

      <label className="check">
        <input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} />
        <span>ค้นคว้าก่อนเขียน (ใช้การค้นเว็บ: เกมคู่แข่ง และคีย์เวิร์ดสำหรับหน้าร้านค้าหรือโฆษณา)</span>
      </label>
      {!research && outreach && <p className="hint">การติดต่อครีเอเตอร์ยังค้นเว็บหารายชื่อ แม้ปิดการค้นคว้า</p>}

      <label className="field">
        <span>ความลึก</span>
        <select value={depth} onChange={(e) => setDepth(e.target.value as "standard" | "deep")}>
          <option value="standard">มาตรฐาน (ถูกกว่า)</option>
          <option value="deep">ลึก (ค้นมากขึ้น เขียนแผนด้วยโมเดลแรงขึ้น)</option>
        </select>
      </label>
      <label className="field">
        <span>ชื่องาน (ไม่บังคับ)</span>
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        <span>บันทึกผลงานลง repo ของเกมด้วย (กิ่ง forge/ แยก ไม่แตะ main)</span>
      </label>

      <dl className="rows">
        <div className="row"><dt>จำนวนชิ้นงาน</dt><dd>ค้นคว้า {counts.research} + เขียน {counts.writing} + แผน {counts.plan}</dd></div>
        <div className="row"><dt><strong>ราคาสูงสุดจากเซิร์ฟเวอร์</strong></dt><dd><strong>{ceiling !== null ? usd(ceiling) : estimating ? "กำลังคำนวณ…" : "-"}</strong></dd></div>
      </dl>
      <p className="hint">ราคาสูงสุดคือเพดานของงานนี้ด้วย งานจะไม่ใช้เกินนี้</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {showReason && <p className="field-error">{blocked}</p>}

      {confirming && !blocked && ceiling !== null ? (
        <div className="promo-confirm">
          <Notice tone="warn">ยืนยันสั่งชุดโปรโมท "{name.trim()}" {deliverables.length} อย่าง {languages.length} ภาษา ใช้เงินสูงสุด {usd(ceiling)}{save ? " และบันทึกลง repo" : ""}</Notice>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "กำลังสั่งงาน…" : "ยืนยัน สั่งงาน"}</button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!!blocked} onClick={() => setConfirming(true)}>
            {ceiling !== null && !blocked ? `สั่งชุดโปรโมท (สูงสุด ${usd(ceiling)})` : "สั่งชุดโปรโมท"}
          </button>
        </div>
      )}
    </section>
  );
}

function PromoJob({ job }: { job: Job }) {
  const name = str(record(record(job.params).game).name, 100);
  const headline = job.result?.summary?.split("\n").find((l) => l.trim() !== "")?.replace(/^[#\s]+/, "");
  return (
    <article className="card">
      <div className="card-head">
        <h2>{job.title}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">สั่งเมื่อ{timeAgo(job.proposed_at)}{name ? ` · ${name}` : ""}{job.progress?.note ? ` · ${job.progress.note}` : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {headline && <p className="summary promo-headline">{headline}</p>}
      {job.status === "succeeded"
        ? <div className="actions"><a className="btn" href={`#/results/${job.id}`}>อ่านรายงาน</a></div>
        : <p className="hint job-state">{jobState(job)}</p>}
    </article>
  );
}

export function Promo() {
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
      <PageTitle title="ชุดโปรโมทเกม" sub="หน้าร้านค้า ชุดสื่อ ปฏิทินโซเชียล สคริปต์วิดีโอ และแผนเปิดตัว" />
      {error && <Notice tone="bad">{error}</Notice>}
      {repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <OrderForm repo={repo} onCreated={jobs.reload} />}
      <h2 className="section">ชุดโปรโมทล่าสุด</h2>
      {jobs.error && <Notice tone="bad">{jobs.error}</Notice>}
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีชุดโปรโมท</Empty>
        : jobs.data?.slice(0, 20).map((j) => <PromoJob key={j.id} job={j} />)}
    </>
  );
}
