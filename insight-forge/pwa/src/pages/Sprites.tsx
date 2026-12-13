import { useEffect, useMemo, useState } from "react";
import { ApiError, api } from "../api";
import { timeAgo } from "../format";
import { usePolling } from "../hooks";
import type { Job, SpriteAction, SpriteCatalog } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";

/**
 * Sprite characters: upload one picture, pick the moves, and Meshy builds a
 * rigged 3D character. The studio then renders 8-direction pixel sprite
 * sheets in the browser for free.
 */

/** A sword fighter's standard set, the one the knight prototype used. Walking and running come free with the rig. */
const PRESETS: { label: string; ids: number[] }[] = [
  { label: "ชุดนักดาบ", ids: [89, 4, 97, 219, 86] },
  { label: "ชุดนักดาบเต็ม", ids: [89, 4, 97, 219, 86, 92, 105, 242, 240, 221] },
];
const PAGE = 48;
const MAX_ACTIONS = 20;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

function ActionCard({ a, on, owned, toggle }: { a: SpriteAction; on: boolean; owned: boolean; toggle: () => void }) {
  return (
    <button type="button" className={`anim ${on ? "anim-on" : ""}`} onClick={toggle} aria-pressed={on}>
      {a.preview_url ? <img src={a.preview_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="anim-noimg">ไม่มีภาพ</span>}
      <span className="anim-name">{a.name}</span>
      <span className="anim-meta">{a.sub_category || a.category}{owned ? " · มีแล้ว ฟรี" : ""}</span>
    </button>
  );
}

function CreateForm({ catalog, repo, onCreated }: { catalog: SpriteCatalog; repo: string; onCreated: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [height, setHeight] = useState("1.8");
  const [picked, setPicked] = useState<number[]>(PRESETS[0]!.ids);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const byId = useMemo(() => new Map(catalog.actions.map((a) => [a.action_id, a])), [catalog]);
  const owned = useMemo(() => new Set(catalog.owned), [catalog]);
  const categories = useMemo(() => [...new Set(catalog.actions.map((a) => a.category).filter(Boolean))].sort(), [catalog]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.actions.filter((a) => (!category || a.category === category) && (!q || `${a.name} ${a.category} ${a.sub_category}`.toLowerCase().includes(q)));
  }, [catalog, query, category]);

  const { credits, month } = catalog;
  const toBuy = picked.filter((id) => !owned.has(String(id))).length;
  const cost = credits.model + credits.rig + credits.perAction * toBuy;
  const left = Math.max(0, month.cap - month.spent);
  const h = Number(height);

  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_ACTIONS ? p : [...p, id]));

  const choose = (f: File | null) => {
    setError(null);
    if (f && !IMAGE_TYPES.includes(f.type)) return setError("ใช้ได้เฉพาะ PNG, JPG หรือ WebP");
    if (f && f.size > 10 * 1024 * 1024) return setError("รูปต้องไม่เกิน 10 MB");
    setFile(f);
    setPreview(f ? URL.createObjectURL(f) : null);
    if (f && !name) setName(f.name.replace(/\.[^.]+$/, "").slice(0, 60));
  };

  const problem = !file ? "เลือกรูปตัวละครก่อน"
    : !name.trim() ? "ตั้งชื่อตัวละคร"
    : !(h >= 0.3 && h <= 5) ? "ความสูง 0.3 ถึง 5 เมตร"
    : cost > left ? `เครดิต Meshy เดือนนี้เหลือ ${left} ไม่พอ (ต้องใช้ ${cost})`
    : null;

  const submit = async () => {
    if (problem || !file) return;
    setError(null);
    try {
      setBusy("กำลังอัปโหลดรูป…");
      const key = await api.upload(file);
      setBusy("กำลังสั่งงาน…");
      await api.runSprite({
        type: "sprite.character",
        title: `สไปรต์ ${name.trim()}`,
        repo,
        ref: "main",
        requested_by: "forge-app",
        max_cost_usd: 0,
        params: {
          image_key: key,
          name: name.trim(),
          height_m: h,
          max_credits: cost,
          actions: picked.map((id) => ({ id, name: byId.get(id)?.name ?? `Action ${id}` })),
        },
      });
      setFile(null);
      setPreview(null);
      setName("");
      onCreated();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สั่งงานไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card">
      <h2>สร้างตัวละครใหม่</h2>
      <p className="hint">อัปโหลดรูปตัวละครเต็มตัว ยืนตรง เห็นแขนขาชัด พื้นหลังเรียบ Meshy จะปั้นเป็น 3 มิติ ใส่กระดูก แล้วใส่ท่าที่เลือก</p>
      <label className="field">
        <span>รูปตัวละคร</span>
        <input type="file" accept={IMAGE_TYPES.join(",")} onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </label>
      {preview && <img className="sprite-upload" src={preview} alt="รูปตัวละครที่เลือก" />}
      <div className="field-row">
        <label className="field">
          <span>ชื่อ</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>ความสูง (เมตร)</span>
          <input inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
        </label>
      </div>

      <h3 className="sub">เลือกท่า ({picked.length}/{MAX_ACTIONS})</h3>
      <p className="hint">เดินและวิ่งได้ฟรีพร้อมโครงกระดูก ท่าที่เคยซื้อแล้วใช้ซ้ำได้ฟรีกับทุกตัวละคร</p>
      <div className="filters">
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="filter" onClick={() => setPicked(p.ids.filter((id) => byId.has(id)))}>{p.label}</button>
        ))}
        <button type="button" className="filter" onClick={() => setPicked([])}>ล้าง</button>
      </div>
      {picked.length > 0 && (
        <ul className="picked">
          {picked.map((id) => (
            <li key={id}>
              <button type="button" className="chip chip-info" onClick={() => toggle(id)} aria-label={`เอา ${byId.get(id)?.name ?? id} ออก`}>
                {byId.get(id)?.name ?? id} ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="field-row">
        <label className="field">
          <span>ค้นหาท่า</span>
          <input value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} placeholder="เช่น slash, jump, dance" />
        </label>
        <label className="field">
          <span>หมวด</span>
          <select value={category} onChange={(e) => { setCategory(e.target.value); setShown(PAGE); }}>
            <option value="">ทั้งหมด ({catalog.actions.length})</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      </div>
      <div className="anims">
        {list.slice(0, shown).map((a) => (
          <ActionCard key={a.action_id} a={a} on={picked.includes(a.action_id)} owned={owned.has(String(a.action_id))} toggle={() => toggle(a.action_id)} />
        ))}
      </div>
      {list.length === 0 && <p className="hint">ไม่พบท่าที่ตรงกับคำค้น</p>}
      {list.length > shown && <button type="button" className="btn" onClick={() => setShown((n) => n + PAGE)}>แสดงเพิ่ม ({list.length - shown})</button>}

      <dl className="rows">
        <div className="row"><dt>ปั้นโมเดล + กระดูก</dt><dd>{credits.model + credits.rig} เครดิต</dd></div>
        <div className="row"><dt>ท่าใหม่ {toBuy} ท่า</dt><dd>{credits.perAction * toBuy} เครดิต</dd></div>
        <div className="row"><dt><strong>รวมสูงสุด</strong></dt><dd><strong>{cost} เครดิต</strong></dd></div>
        <div className="row"><dt>เครดิตเดือนนี้</dt><dd>ใช้ {month.spent} จาก {month.cap}</dd></div>
      </dl>
      <p className="hint">ไม่ใช้งบ Claude งานที่ล้มเหลวคืนเครดิต เพดานของงานนี้คือยอดรวมด้านบน</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {problem && file && <p className="field-error">{problem}</p>}
      <div className="actions">
        <button className="btn btn-primary" disabled={!!problem || !!busy} onClick={submit}>{busy ?? `สร้างตัวละคร (${cost} เครดิต)`}</button>
      </div>
    </section>
  );
}

function SpriteJob({ job }: { job: Job }) {
  const name = (job.params as { name?: string }).name ?? job.title;
  return (
    <article className="card">
      <div className="card-head">
        <h2>{name}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">สั่งเมื่อ{timeAgo(job.proposed_at)}{job.progress?.note ? ` · ${job.progress.note}` : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {job.result?.summary && <p className="summary">{job.result.summary}</p>}
      {job.status === "succeeded" && (
        <div className="actions"><a className="btn btn-primary" href={`#/studio/${job.id}`}>เปิดสตูดิโอ ทำสไปรต์ 8 ทิศ</a></div>
      )}
    </article>
  );
}

export function Sprites() {
  const [catalog, setCatalog] = useState<SpriteCatalog | null>(null);
  const [repo, setRepo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const jobs = usePolling(() => api.jobs().then((all) => all.filter((j) => j.type === "sprite.character")), 20_000);

  const loadCatalog = () =>
    Promise.all([api.spriteCatalog(), api.settings()]).then(
      ([c, s]) => { setCatalog(c); setRepo(s.settings.allowed_repos[0] ?? ""); },
      (e: unknown) => setError(e instanceof ApiError ? e.message : "โหลดรายการท่าไม่สำเร็จ"),
    );
  useEffect(() => { void loadCatalog(); }, []);

  return (
    <>
      <PageTitle title="สไปรต์" sub="รูปเดียว เป็นตัวละครเดินได้ 8 ทิศ แบบเกม Ragnarok" />
      {error && <Notice tone="bad">{error}</Notice>}
      {!catalog || repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <CreateForm catalog={catalog} repo={repo} onCreated={() => { jobs.reload(); void loadCatalog(); }} />}
      <h2 className="section">ตัวละครของฉัน</h2>
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีตัวละคร</Empty>
        : jobs.data?.map((j) => <SpriteJob key={j.id} job={j} />)}
    </>
  );
}
