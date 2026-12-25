import { useEffect, useMemo, useRef, useState } from "react";
import { takeHandoff } from "../media/handoff";
import { ApiError, api, call, fileUrl } from "../api";
import { externalCost, timeAgo } from "../format";
import { usePolling } from "../hooks";
import type { Estimate, FieldErrorView, Job, JobOutputs } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";

/**
 * 3D props (weapons, furniture, trees, buildings, items) as GLB files made by
 * Meshy, from a text prompt or a picture, optionally retextured. The page
 * builds a prop.model order, shows its exact worst-case Meshy credits against
 * this month's remaining credits, and runs it after a confirm step.
 */

const TYPE = "prop.model";
const MAX_ITEMS = 30;
const PROMPT_MAX = 800;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
/** Stands in for a picture not uploaded yet, so the order can be priced before uploading. */
const PLACEHOLDER_UPLOAD = "uploads/00000000-0000-0000-0000-000000000000.png";
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

type Quality = "game" | "hero";
type Res = "2k" | "4k" | "8k";

/** Shown next to each choice; the cost the page trusts comes from the server's estimate. */
const QUALITY: Record<Quality, { label: string; hint: string; poly: [number, number, number] }> = {
  game: { label: "เกม (โพลีต่ำ)", hint: "โมเดลเบา พร้อมใช้ในเกม เท็กซ์เจอร์ 2K", poly: [500, 30_000, 8_000] },
  hero: { label: "ฮีโร่ (ละเอียด)", hint: "ละเอียดสูง เท็กซ์เจอร์ PBR ได้ ใช้กับของเด่นไม่กี่ชิ้น", poly: [1_000, 300_000, 30_000] },
};
const genCredits = (q: Quality, r: Res) => (q === "game" ? 20 : r === "8k" ? 35 : 30);
const retexCredits = (r: Res) => (r === "8k" ? 15 : 10);

interface Draft {
  key: number;
  id: string;
  mode: "text" | "image";
  prompt: string;
  file: File | null;
  preview: string | null;
  texturePrompt: string;
  polycount: string;
  retexture: boolean;
  retexturePrompt: string;
}

interface Usage { service: string; unit: string; spent: number; cap: number }
interface EstimateReply { valid: boolean; errors: FieldErrorView[]; estimate: Estimate | null }

let nextKey = 1;
const blank = (id = ""): Draft => ({ key: nextKey++, id, mode: "text", prompt: "", file: null, preview: null, texturePrompt: "", polycount: "", retexture: false, retexturePrompt: "" });

/** A file-name id from a prompt: its first English words, or prop-<n>. */
function slug(text: string, taken: Set<string>, n: number): string {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").split("-").slice(0, 4).join("-").slice(0, 34) || `prop-${n}`;
  let id = /^[a-z0-9]/.test(base) ? base : `p${base}`.slice(0, 34);
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  taken.add(id);
  return id;
}

function buildOrder(repo: string, title: string, f: { quality: Quality; res: Res; pbr: boolean; style: string; save: boolean; items: Draft[] }, uploads: Map<number, string>) {
  const hero = f.quality === "hero";
  return {
    type: TYPE,
    title: title.trim() || `โมเดล 3 มิติ ${f.items.length} ชิ้น`,
    repo,
    ref: "main",
    requested_by: "forge-app",
    max_cost_usd: 0,
    params: {
      quality: f.quality,
      ...(f.style.trim() ? { style: f.style.trim() } : {}),
      ...(hero ? { texture_resolution: f.res, ...(f.pbr ? { enable_pbr: true } : {}) } : {}),
      ...(f.save ? { save_to_repo: true } : {}),
      items: f.items.map((d) => ({
        id: d.id.trim(),
        ...(d.mode === "text" ? { prompt: d.prompt.trim() } : { image: { upload: uploads.get(d.key) ?? PLACEHOLDER_UPLOAD } }),
        ...(d.texturePrompt.trim() ? { texture_prompt: d.texturePrompt.trim() } : {}),
        ...(d.polycount.trim() ? { polycount: Number(d.polycount) } : {}),
        ...(d.retexture ? { retexture: { prompt: d.retexturePrompt.trim() } } : {}),
      })),
    },
  };
}

/** The first problem the owner must fix before the order can run, in Thai. */
function localProblem(items: Draft[], quality: Quality, style: string): string | null {
  if (items.length === 0) return "เพิ่มอย่างน้อยหนึ่งชิ้น";
  if (items.length > MAX_ITEMS) return `ได้สูงสุด ${MAX_ITEMS} ชิ้นต่องาน`;
  const seen = new Set<string>();
  const extra = style.trim() ? style.trim().length + 2 : 0;
  const [min, max] = QUALITY[quality].poly;
  for (const [i, d] of items.entries()) {
    const n = `ชิ้นที่ ${i + 1}`;
    if (!ID_RE.test(d.id.trim())) return `${n}: ชื่อไฟล์ใช้ a-z 0-9 - _ ไม่เกิน 40 ตัว`;
    if (seen.has(d.id.trim())) return `${n}: ชื่อไฟล์ซ้ำ`;
    seen.add(d.id.trim());
    if (d.mode === "text" && !d.prompt.trim()) return `${n}: เขียนคำบรรยายของชิ้นนี้`;
    if (d.mode === "image" && !d.file) return `${n}: เลือกรูป`;
    if (d.mode === "text" && d.prompt.trim().length + extra > PROMPT_MAX) return `${n}: คำบรรยายรวมสไตล์ยาวเกิน ${PROMPT_MAX} ตัวอักษร`;
    if (d.polycount.trim() && !(Number.isInteger(Number(d.polycount)) && Number(d.polycount) >= min && Number(d.polycount) <= max)) return `${n}: จำนวนโพลีกอน ${min.toLocaleString()} ถึง ${max.toLocaleString()}`;
    if (d.retexture && !d.retexturePrompt.trim()) return `${n}: เขียนเท็กซ์เจอร์ใหม่ หรือปิดการลงสีใหม่`;
  }
  return null;
}

function ItemEditor({ d, index, quality, onChange, onRemove }: { d: Draft; index: number; quality: Quality; onChange: (patch: Partial<Draft>) => void; onRemove: () => void }) {
  const [min, max, def] = QUALITY[quality].poly;
  const choose = (f: File | null) => {
    if (f && (!IMAGE_TYPES.includes(f.type) || f.size > 10 * 1024 * 1024)) return alert("ใช้ได้เฉพาะ PNG, JPG หรือ WebP ไม่เกิน 10 MB");
    if (d.preview) URL.revokeObjectURL(d.preview);
    onChange({ file: f, preview: f ? URL.createObjectURL(f) : null });
  };
  return (
    <li className="props-item">
      <div className="props-item-head">
        <span className="props-num">{index + 1}</span>
        <input aria-label="ชื่อไฟล์" value={d.id} maxLength={40} placeholder="ชื่อไฟล์ เช่น jade-sword" onChange={(e) => onChange({ id: e.target.value.toLowerCase() })} />
        <button type="button" className="btn btn-small btn-danger" onClick={onRemove} aria-label={`ลบชิ้นที่ ${index + 1}`}>ลบ</button>
      </div>
      <div className="filters props-mode" role="group" aria-label="สร้างจาก">
        <button type="button" className={`filter ${d.mode === "text" ? "filter-on" : ""}`} aria-pressed={d.mode === "text"} onClick={() => onChange({ mode: "text" })}>จากคำบรรยาย</button>
        <button type="button" className={`filter ${d.mode === "image" ? "filter-on" : ""}`} aria-pressed={d.mode === "image"} onClick={() => onChange({ mode: "image" })}>จากรูป</button>
      </div>
      {d.mode === "text" ? (
        <label className="field">
          <span>คำบรรยาย (ภาษาอังกฤษได้ผลดีที่สุด)</span>
          <textarea rows={2} maxLength={PROMPT_MAX} value={d.prompt} placeholder="a straight jian sword with a jade pommel and red tassel" onChange={(e) => onChange({ prompt: e.target.value })} />
        </label>
      ) : (
        <label className="field">
          <span>รูปต้นแบบ (วัตถุชิ้นเดียว พื้นหลังเรียบ)</span>
          <input type="file" accept={IMAGE_TYPES.join(",")} onChange={(e) => choose(e.target.files?.[0] ?? null)} />
          {d.preview && <img className="props-preview" src={d.preview} alt={`รูปต้นแบบชิ้นที่ ${index + 1}`} />}
        </label>
      )}
      <details className="props-more">
        <summary>ตั้งค่าเพิ่ม{d.texturePrompt || d.polycount || d.retexture ? " ·  มีการตั้งค่า" : ""}</summary>
        <label className="field">
          <span>เท็กซ์เจอร์ (ไม่บังคับ)</span>
          <input value={d.texturePrompt} maxLength={PROMPT_MAX} placeholder="dark rosewood with brass fittings" onChange={(e) => onChange({ texturePrompt: e.target.value })} />
        </label>
        <label className="field">
          <span>จำนวนโพลีกอน ({min.toLocaleString()}–{max.toLocaleString()} ค่าเริ่มต้น {def.toLocaleString()})</span>
          <input inputMode="numeric" value={d.polycount} placeholder={String(def)} onChange={(e) => onChange({ polycount: e.target.value.replace(/[^0-9]/g, "") })} />
        </label>
        <label className="check props-check">
          <input type="checkbox" checked={d.retexture} onChange={(e) => onChange({ retexture: e.target.checked })} />
          <span>ลงสีใหม่อีกรอบหลังปั้นเสร็จ</span>
        </label>
        {d.retexture && (
          <label className="field">
            <span>เท็กซ์เจอร์ใหม่</span>
            <input value={d.retexturePrompt} maxLength={PROMPT_MAX} placeholder="weathered red lacquer, gold trim" onChange={(e) => onChange({ retexturePrompt: e.target.value })} />
          </label>
        )}
      </details>
    </li>
  );
}

function CreateForm({ repo, onCreated }: { repo: string; onCreated: () => void }) {
  // A draft from the order page, taken once.
  const [handoff] = useState(() => takeHandoff("prop.model"));
  const [title, setTitle] = useState(handoff?.title ?? "");
  const [quality, setQuality] = useState<Quality>("game");
  const [res, setRes] = useState<Res>("2k");
  const [pbr, setPbr] = useState(false);
  const [style, setStyle] = useState(typeof handoff?.params.style === "string" ? handoff.params.style : "wuxia game prop, stylized hand-painted");
  const [save, setSave] = useState(false);
  const [items, setItems] = useState<Draft[]>(() => {
    const drafted = Array.isArray(handoff?.params.items) ? (handoff.params.items as { id?: unknown; prompt?: unknown }[]) : [];
    const list = drafted.filter((d) => typeof d.id === "string" && typeof d.prompt === "string").map((d) => ({ ...blank(d.id as string), prompt: d.prompt as string }));
    return list.length > 0 ? list : [blank("prop-1")];
  });
  const [bulk, setBulk] = useState("");
  const [estimate, setEstimate] = useState<EstimateReply | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    call<{ services: Usage[] }>("GET", "/services/usage").then(
      (r) => setUsage(r.services.find((s) => s.service === "meshy") ?? null),
      () => setUsage(null),
    );
  }, []);

  const form = { quality, res, pbr, style, save, items };
  const problem = localProblem(items, quality, style);
  const orderKey = JSON.stringify(buildOrder(repo, title, form, new Map()));

  // Price the order on the server whenever it changes; the server's number is the one that counts.
  useEffect(() => {
    setConfirming(false);
    if (problem) return setEstimate(null);
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      call<EstimateReply>("POST", "/orders/estimate", { order: JSON.parse(orderKey) }).then(
        (r) => { if (seq.current === mine) setEstimate(r); },
        (e: unknown) => { if (seq.current === mine) setError(e instanceof ApiError ? e.message : "คำนวณราคาไม่สำเร็จ"); },
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [orderKey, problem]);

  const cost = estimate?.valid ? (estimate.estimate?.external ?? []).find((e) => e.service === "meshy") : undefined;
  const left = usage ? Math.max(0, usage.cap - usage.spent) : null;
  const blocked = problem
    ?? (estimate && !estimate.valid ? `ใบสั่งไม่ผ่าน: ${estimate.errors.map((e) => `${e.field} ${e.message}`).join("; ")}` : null)
    ?? (!cost ? "กำลังคำนวณราคา…" : null)
    ?? (left === null ? "อ่านเครดิตคงเหลือไม่ได้" : cost && cost.amount > left ? `เครดิต Meshy เดือนนี้เหลือ ${left} ไม่พอ (ต้องใช้สูงสุด ${cost?.amount})` : null);

  const patch = (key: number, p: Partial<Draft>) => setItems((list) => list.map((d) => (d.key === key ? { ...d, ...p } : d)));
  const remove = (key: number) => setItems((list) => list.filter((d) => d.key !== key));
  const add = () => setItems((list) => (list.length >= MAX_ITEMS ? list : [...list, blank(slug("", new Set(list.map((d) => d.id)), list.length + 1))]));

  const pasteBulk = () => {
    const lines = bulk.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return;
    setItems((list) => {
      const keep = list.filter((d) => d.mode === "image" || d.prompt.trim());
      const taken = new Set(keep.map((d) => d.id));
      const added = lines.slice(0, MAX_ITEMS - keep.length).map((line, i) => ({ ...blank(slug(line, taken, keep.length + i + 1)), prompt: line.slice(0, PROMPT_MAX) }));
      return [...keep, ...added];
    });
    setBulk("");
  };

  const submit = async () => {
    if (blocked || !cost) return;
    setError(null);
    try {
      const uploads = new Map<number, string>();
      const pictures = items.filter((d) => d.mode === "image" && d.file);
      for (const [i, d] of pictures.entries()) {
        setBusy(`กำลังอัปโหลดรูป ${i + 1}/${pictures.length}…`);
        uploads.set(d.key, await api.upload(d.file!));
      }
      setBusy("กำลังสั่งงาน…");
      await call<{ job: Job }>("POST", "/orders/run", { order: buildOrder(repo, title, form, uploads), cap_usd: 0 });
      items.forEach((d) => d.preview && URL.revokeObjectURL(d.preview));
      setItems([blank("prop-1")]);
      setTitle("");
      setConfirming(false);
      setUsage((u) => (u ? { ...u, spent: u.spent + cost.amount } : u));
      onCreated();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สั่งงานไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(null);
    }
  };

  const perProp = genCredits(quality, res);
  return (
    <section className="card">
      <h2>สั่งทำโมเดลใหม่</h2>
      <p className="hint">อาวุธ เครื่องเรือน ต้นไม้ อาคาร ของใช้ ได้ไฟล์ GLB พร้อมภาพตัวอย่าง วางฐานที่พื้น ขนาดตามจริง</p>
      <label className="field">
        <span>ชื่องาน</span>
        <input value={title} maxLength={200} placeholder="เช่น อาวุธสำนักบู๊ตึ๊ง" onChange={(e) => setTitle(e.target.value)} />
      </label>

      <h3 className="sub">คุณภาพ</h3>
      <div className="props-quality" role="radiogroup" aria-label="คุณภาพ">
        {(Object.keys(QUALITY) as Quality[]).map((q) => (
          <button key={q} type="button" role="radio" aria-checked={quality === q} className={`props-q ${quality === q ? "props-q-on" : ""}`} onClick={() => setQuality(q)}>
            <strong>{QUALITY[q].label}</strong>
            <span>{genCredits(q, q === "hero" ? res : "2k")} เครดิต/ชิ้น · ลงสีใหม่ +{retexCredits(q === "hero" ? res : "2k")}</span>
            <span className="props-q-hint">{QUALITY[q].hint}</span>
          </button>
        ))}
      </div>
      {quality === "hero" && (
        <div className="field-row">
          <label className="field">
            <span>ความละเอียดเท็กซ์เจอร์</span>
            <select value={res} onChange={(e) => setRes(e.target.value as Res)}>
              <option value="2k">2K</option>
              <option value="4k">4K</option>
              <option value="8k">8K (+5 เครดิต)</option>
            </select>
          </label>
          <label className="check props-check">
            <input type="checkbox" checked={pbr} onChange={(e) => setPbr(e.target.checked)} />
            <span>แผนที่ PBR (โลหะ ความหยาบ นอร์มอล)</span>
          </label>
        </div>
      )}

      <label className="field">
        <span>สไตล์ร่วม (ต่อท้ายทุกคำบรรยาย)</span>
        <input value={style} maxLength={PROMPT_MAX} onChange={(e) => setStyle(e.target.value)} />
      </label>

      <h3 className="sub">ชิ้นงาน ({items.length}/{MAX_ITEMS})</h3>
      <ol className="props-items">
        {items.map((d, i) => (
          <ItemEditor key={d.key} d={d} index={i} quality={quality} onChange={(p) => patch(d.key, p)} onRemove={() => remove(d.key)} />
        ))}
      </ol>
      <button type="button" className="btn" onClick={add} disabled={items.length >= MAX_ITEMS}>+ เพิ่มชิ้น</button>

      <details className="props-more">
        <summary>วางหลายชิ้นพร้อมกัน</summary>
        <label className="field">
          <span>หนึ่งบรรทัดต่อหนึ่งชิ้น</span>
          <textarea rows={5} value={bulk} placeholder={"a bronze incense burner\na bamboo umbrella\na stone guardian lion"} onChange={(e) => setBulk(e.target.value)} />
        </label>
        <button type="button" className="btn" onClick={pasteBulk} disabled={!bulk.trim()}>เพิ่มจากรายการ</button>
      </details>

      <label className="check props-check">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        <span>บันทึกไฟล์ลง repo ของเกม (กิ่ง forge/…)</span>
      </label>
      {save && <p className="hint">ไฟล์ GLB ที่ใหญ่เกิน 10 MB จะเก็บไว้ใน Forge เท่านั้น ไม่ส่งเข้า repo ดาวน์โหลดได้จากหน้าผลลัพธ์</p>}

      <dl className="rows">
        <div className="row"><dt>ต่อชิ้น</dt><dd>{perProp} เครดิต</dd></div>
        <div className="row"><dt><strong>รวมสูงสุด</strong></dt><dd><strong>{cost ? externalCost(cost) : "—"}</strong></dd></div>
        <div className="row"><dt>เครดิตเดือนนี้</dt><dd>{usage ? `ใช้ ${usage.spent.toLocaleString()} จาก ${usage.cap.toLocaleString()} · เหลือ ${left!.toLocaleString()}` : "—"}</dd></div>
      </dl>
      <p className="hint">ไม่ใช้งบ Claude งานที่ล้มเหลวคืนเครดิต ยอดรวมสูงสุดคือเพดานของงานนี้</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {blocked && <p className="field-error">{blocked}</p>}

      {confirming && cost ? (
        <div className="props-confirm" role="alertdialog" aria-label="ยืนยันการสั่งงาน">
          <p>สั่งทำ {items.length} ชิ้น ใช้เครดิต Meshy สูงสุด <strong>{cost.amount.toLocaleString()}</strong> เครดิต (เหลือ {left?.toLocaleString()}) ยืนยันไหม?</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={!!busy}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={!!busy || !!blocked}>{busy ?? `ยืนยัน ใช้ ${cost.amount} เครดิต`}</button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!!blocked} onClick={() => setConfirming(true)}>{cost ? `สั่งทำ (${cost.amount} เครดิต)` : "สั่งทำ"}</button>
        </div>
      )}
    </section>
  );
}

function PropJob({ job }: { job: Job }) {
  const [outputs, setOutputs] = useState<JobOutputs | null>(null);
  const finished = job.status === "succeeded" || job.status === "failed";
  useEffect(() => {
    if (job.status === "running" || finished) api.outputs(job.id).then(setOutputs, () => setOutputs(null));
  }, [job.id, job.status, job.progress?.done, finished]);
  const thumbs = useMemo(
    () => (outputs?.items ?? []).flatMap((i) => (i.files ?? []).filter((f) => f.kind === "thumbnail").map((f) => ({ id: i.id, key: f.key }))),
    [outputs],
  );
  const count = ((job.params as { items?: unknown[] }).items ?? []).length;
  // Nothing is sent to Meshy when the order starts: the first cron round (every 5 minutes) sends it.
  const waiting = job.status === "approved" || (job.status === "running" && !job.progress?.done && !job.progress?.note);
  return (
    <article className="card">
      <div className="card-head">
        <h2>{job.title}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">{count} ชิ้น · สั่งเมื่อ{timeAgo(job.proposed_at)}{job.progress?.note ? ` · ${job.progress.note}` : waiting ? " · รอรอบถัดไป Meshy เริ่มภายใน 5 นาที" : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {job.result?.summary && <p className="summary">{job.result.summary}</p>}
      {thumbs.length > 0 && (
        <ul className="props-thumbs">
          {thumbs.map((t) => (
            <li key={t.key}>
              <img src={fileUrl(t.key)} alt={t.id} loading="lazy" />
              <span>{t.id}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="actions"><a className="btn" href={`#/results/${job.id}`}>ดูผลลัพธ์</a></div>
    </article>
  );
}

export function Props() {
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
      <PageTitle title="โมเดล 3 มิติ" sub="ของประกอบฉากสำหรับเกมกำลังภายใน เป็นไฟล์ GLB ด้วย Meshy" />
      {error && <Notice tone="bad">{error}</Notice>}
      {repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <CreateForm repo={repo} onCreated={jobs.reload} />}
      <h2 className="section">งานล่าสุด</h2>
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีงานโมเดล 3 มิติ</Empty>
        : jobs.data?.slice(0, 20).map((j) => <PropJob key={j.id} job={j} />)}
    </>
  );
}
