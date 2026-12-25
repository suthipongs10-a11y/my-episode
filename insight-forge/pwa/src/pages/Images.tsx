import { useEffect, useMemo, useRef, useState } from "react";
import { takeHandoff } from "../media/handoff";
import { ApiError, api, call, fileUrl } from "../api";
import { externalCost, timeAgo, usd } from "../format";
import { usePolling } from "../hooks";
import type { Job } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";

/**
 * Pictures with Gemini: many game pictures in one order (scenes, item icons,
 * portraits, backgrounds). The exact worst-case price comes from the server's
 * estimate; the table below only helps pick a model.
 */

type Thinking = "MINIMAL" | "MEDIUM" | "HIGH";
type Label = "" | "character" | "object" | "style";

/** Mirror of worker/src/gemini/pricing.ts (USD per 1M tokens, checked 2026-12-25), for the model picker only. */
interface ModelInfo {
  id: string;
  name: string;
  note: string;
  input: number;
  text: number;
  image: number;
  sizes: Record<string, number>;
  defaultSize: string;
  ratios: string[];
  maxRefs: number;
  transparent: boolean;
  thinking: Thinking[];
  defaultThinking: Thinking;
}

const ALL_RATIOS = ["1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
const TEN_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
const THINK_TOKENS: Record<Thinking, number> = { MINIMAL: 2000, MEDIUM: 8000, HIGH: 24000 };
const THINK_LABEL: Record<Thinking, string> = { MINIMAL: "น้อย (เร็ว ถูก)", MEDIUM: "กลาง", HIGH: "มาก (คิดละเอียด)" };
const LABEL_TEXT: Record<Label, string> = { "": "ทั่วไป", character: "ตัวละคร", object: "สิ่งของ", style: "สไตล์ภาพ" };

const MODELS: ModelInfo[] = [
  { id: "gemini-nano-banana-3", name: "Nano Banana 3", note: "รุ่นใหม่สุด ค่าเริ่มต้น ถึง 8K ทำพื้นหลังโปร่งใสได้", input: 1.5, text: 7.5, image: 30, sizes: { "1K": 1120, "2K": 1680, "4K": 3780, "8K": 11340 }, defaultSize: "2K", ratios: ALL_RATIOS, maxRefs: 14, transparent: true, thinking: ["MINIMAL", "MEDIUM", "HIGH"], defaultThinking: "MEDIUM" },
  { id: "gemini-3-pro-image", name: "Nano Banana Pro", note: "รุ่นพรีเมียม ฉากซับซ้อน ตัวอักษรในภาพ มีช่องอ้างอิงสไตล์", input: 2, text: 12, image: 120, sizes: { "1K": 1120, "2K": 1120, "4K": 2000 }, defaultSize: "2K", ratios: TEN_RATIOS, maxRefs: 14, transparent: false, thinking: [], defaultThinking: "HIGH" },
  { id: "gemini-nano-banana-2.1", name: "Nano Banana 2.1", note: "รุ่นก่อน ราคาเท่า NB3 ถึง 4K", input: 1.5, text: 7.5, image: 30, sizes: { "1K": 1120, "2K": 1680, "4K": 3780 }, defaultSize: "2K", ratios: ALL_RATIOS, maxRefs: 14, transparent: false, thinking: ["MINIMAL", "MEDIUM", "HIGH"], defaultThinking: "MEDIUM" },
  { id: "gemini-3.1-flash-lite-image", name: "Nano Banana 2 Lite", note: "ถูกและเร็วสุด 1K เท่านั้น เหมาะทำร่าง ใช้ภาพอ้างอิงได้ไม่เกิน 3", input: 0.25, text: 1.5, image: 30, sizes: { "1K": 1120 }, defaultSize: "1K", ratios: TEN_RATIOS, maxRefs: 3, transparent: false, thinking: ["MINIMAL", "HIGH"], defaultThinking: "MINIMAL" },
];

/** Worst case of one picture with a short prompt and no references, in micro-USD. */
function pictureMicro(m: ModelInfo, size: string, thinking: Thinking): number {
  const t = m.thinking.length ? THINK_TOKENS[thinking] : THINK_TOKENS[m.defaultThinking];
  return Math.ceil(1200 * m.input + (m.sizes[size] ?? 0) * m.image + t * m.text);
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_ITEMS = 200;
const PROMPT_MAX = 6000;
const STYLE_MAX = 4000;
/** Gemini reads any reference at about the same cost, so big files only slow the upload. */
const REF_EDGE = 1536;

interface Ref { key: string; preview: string; label: Label }
interface Item { uid: number; id: string; prompt: string; variants: number; ratio: string }
interface ExternalCost { service: string; amount: number; unit: string }
interface EstimateReply { valid: boolean; errors: { field: string; message: string }[]; estimate: { external?: ExternalCost[] } | null }
interface Usage { service: string; unit: string; spent: number; cap: number }

/** An item named like another item's variant file (hero-2 next to hero with 2 variants), or null. */
function variantClash(items: Item[]): string | null {
  const variants = new Map(items.map((i) => [i.id, i.variants]));
  for (const it of items) {
    const m = /^(.+)-([1-9]\d*)$/.exec(it.id);
    if (!m) continue;
    const n = Number(m[2]);
    const owner = variants.get(m[1]!);
    if (owner !== undefined && n >= 2 && n <= owner) return `ชื่อไฟล์ ${it.id} ชนกับแบบที่ ${n} ของ ${m[1]} เปลี่ยนชื่อรายการใดรายการหนึ่ง`;
  }
  return null;
}

let nextUid = 1;
const newItem = (id: string, prompt = ""): Item => ({ uid: nextUid++, id, prompt, variants: 1, ratio: "" });

/** Shrinks a picture to at most REF_EDGE pixels on its long side before upload; small pictures go as they are. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, REF_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= 4 * 1024 * 1024) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  // WebP keeps transparency; browsers that cannot write it fall back to PNG.
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", 0.92));
  return blob && IMAGE_TYPES.includes(blob.type) ? blob : file;
}

/**
 * Bulk paste: one picture per non-empty line, "id: prompt" names it, otherwise pic-001, pic-002, ...
 * A repeated name gets _2, _3: never -2, which is the file name of another item's second variant.
 */
function parseBulk(text: string, taken: Set<string>): Item[] {
  const out: Item[] = [];
  const used = new Set(taken);
  let n = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    n++;
    const m = /^([a-z0-9][a-z0-9_-]{0,39})\s*:\s*(.+)$/.exec(line);
    let id = m ? m[1]! : `pic-${String(n).padStart(3, "0")}`;
    const prompt = (m ? m[2]! : line).slice(0, PROMPT_MAX);
    if (used.has(id)) {
      let k = 2;
      while (used.has(`${id.slice(0, 36)}_${k}`)) k++;
      id = `${id.slice(0, 36)}_${k}`;
    }
    used.add(id);
    out.push(newItem(id, prompt));
  }
  return out;
}

function CreateForm({ repo, usage, onCreated }: { repo: string; usage: Usage | null; onCreated: () => void }) {
  const [modelId, setModelId] = useState(MODELS[0]!.id);
  const model = MODELS.find((m) => m.id === modelId)!;
  const [size, setSize] = useState(model.defaultSize);
  const [ratio, setRatio] = useState("1:1");
  const [thinking, setThinking] = useState<Thinking>(model.defaultThinking);
  const [transparent, setTransparent] = useState(false);
  // A draft from the order page, taken once.
  const [handoff] = useState(() => takeHandoff("image.generate"));
  const [style, setStyle] = useState(typeof handoff?.params.style === "string" ? handoff.params.style : "");
  const [refs, setRefs] = useState<Ref[]>([]);
  const [items, setItems] = useState<Item[]>(() => {
    const drafted = Array.isArray(handoff?.params.items) ? (handoff.params.items as { id?: unknown; prompt?: unknown }[]) : [];
    const list = drafted.filter((d) => typeof d.id === "string" && typeof d.prompt === "string").map((d) => newItem(d.id as string, d.prompt as string));
    return list.length > 0 ? list : [newItem("pic-001")];
  });
  const [bulk, setBulk] = useState("");
  const [title, setTitle] = useState(handoff?.title ?? "");
  const [save, setSave] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [estimate, setEstimate] = useState<EstimateReply | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  // Keep the settings valid for the chosen model.
  const pickModel = (id: string) => {
    const m = MODELS.find((x) => x.id === id)!;
    setModelId(id);
    if (!(size in m.sizes)) setSize(m.defaultSize);
    if (!m.ratios.includes(ratio)) setRatio("1:1");
    if (!m.thinking.includes(thinking)) setThinking(m.defaultThinking);
    if (!m.transparent) setTransparent(false);
    setItems((list) => list.map((it) => (it.ratio && !m.ratios.includes(it.ratio) ? { ...it, ratio: "" } : it)));
  };

  const order = useMemo(() => ({
    type: "image.generate",
    title: (title.trim() || `ภาพ ${items.length} รายการ`).slice(0, 200),
    repo,
    ref: "main",
    requested_by: "forge-app",
    max_cost_usd: 0,
    params: {
      model: model.id,
      image_size: size,
      aspect_ratio: ratio,
      ...(model.thinking.length ? { thinking } : {}),
      ...(transparent ? { transparent: true } : {}),
      ...(style.trim() ? { style } : {}),
      ...(refs.length ? { references: refs.map((r) => ({ upload: r.key, ...(r.label ? { label: r.label } : {}) })) } : {}),
      items: items.map((it) => ({ id: it.id, prompt: it.prompt, ...(it.variants > 1 ? { variants: it.variants } : {}), ...(it.ratio ? { aspect_ratio: it.ratio } : {}) })),
      ...(save ? { save_to_repo: true } : {}),
    },
  }), [title, items, repo, model, size, ratio, thinking, transparent, style, refs, save]);

  const ids = items.map((i) => i.id);
  const clash = variantClash(items);
  const localProblem =
    items.length === 0 ? "เพิ่มภาพอย่างน้อย 1 รายการ"
    : items.length > MAX_ITEMS ? `สั่งได้ครั้งละไม่เกิน ${MAX_ITEMS} รายการ`
    : items.some((i) => !ID_RE.test(i.id)) ? "ชื่อไฟล์ใช้ได้เฉพาะ a-z 0-9 - _ ไม่เกิน 40 ตัว และขึ้นต้นด้วยตัวอักษรหรือตัวเลข"
    : new Set(ids).size !== ids.length ? "ชื่อไฟล์ซ้ำกัน"
    : clash ? clash
    : items.some((i) => !i.prompt.trim()) ? "ทุกรายการต้องมีคำบรรยายภาพ"
    : refs.length > model.maxRefs ? `${model.name} ใช้ภาพอ้างอิงได้ไม่เกิน ${model.maxRefs} ภาพ`
    : null;

  // Ask the server for the exact worst case whenever the order changes.
  const orderJson = JSON.stringify(order);
  useEffect(() => {
    setConfirming(false);
    if (localProblem) { setEstimate(null); return; }
    const mine = ++seq.current;
    setEstimating(true);
    const timer = setTimeout(() => {
      call<EstimateReply>("POST", "/orders/estimate", { order }).then(
        (r) => { if (seq.current === mine) { setEstimate(r); setEstimating(false); } },
        (e: unknown) => { if (seq.current === mine) { setEstimate(null); setEstimating(false); setError(e instanceof ApiError ? e.message : "คำนวณราคาไม่สำเร็จ"); } },
      );
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderJson, localProblem]);

  const cost = estimate?.estimate?.external?.find((e) => e.service === "gemini") ?? null;
  const left = usage ? Math.max(0, usage.cap - usage.spent) : null;
  const pictures = items.reduce((s, i) => s + i.variants, 0);
  const problem = localProblem
    ?? (estimate && !estimate.valid ? `ใบสั่งไม่ผ่านการตรวจ: ${estimate.errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join(" · ")}` : null)
    ?? (cost && left !== null && cost.amount > left ? `งบ Gemini เดือนนี้เหลือ ${usd(left)} ไม่พอ (งานนี้สูงสุด ${usd(cost.amount)}) ลดจำนวนภาพ ขนาด หรือระดับการคิด` : null);
  const ready = !problem && !!cost && !estimating && !uploading && !busy;

  const addRefs = async (files: FileList | null) => {
    if (!files) return;
    setError(null);
    const list = [...files].slice(0, Math.max(0, model.maxRefs - refs.length));
    if (list.length < files.length) setError(`${model.name} ใช้ภาพอ้างอิงได้ไม่เกิน ${model.maxRefs} ภาพ`);
    setUploading(true);
    try {
      for (const f of list) {
        if (!IMAGE_TYPES.includes(f.type)) { setError("ใช้ได้เฉพาะ PNG, JPG หรือ WebP"); continue; }
        const blob = await shrink(f);
        if (blob.size > 10 * 1024 * 1024) { setError("รูปต้องไม่เกิน 10 MB"); continue; }
        const key = await api.upload(new File([blob], f.name, { type: blob.type }));
        setRefs((r) => [...r, { key, preview: URL.createObjectURL(blob), label: "" }]);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "อัปโหลดไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setUploading(false);
    }
  };

  const removeRef = (key: string) => setRefs((list) => {
    const gone = list.find((r) => r.key === key);
    if (gone) URL.revokeObjectURL(gone.preview);
    return list.filter((r) => r.key !== key);
  });

  const updateItem = (uid: number, patch: Partial<Item>) => setItems((list) => list.map((it) => (it.uid === uid ? { ...it, ...patch } : it)));

  const addBulk = () => {
    // A lone untouched first row is replaced rather than kept empty.
    const keep = items.filter((i) => i.prompt.trim() !== "");
    const added = parseBulk(bulk, new Set(keep.map((i) => i.id)));
    if (added.length === 0) return;
    setItems([...keep, ...added].slice(0, MAX_ITEMS));
    if (keep.length + added.length > MAX_ITEMS) setError(`เก็บไว้ ${MAX_ITEMS} รายการแรก`);
    setBulk("");
  };

  const addOne = () => {
    const taken = new Set(ids);
    let n = items.length + 1;
    while (taken.has(`pic-${String(n).padStart(3, "0")}`)) n++;
    setItems([...items, newItem(`pic-${String(n).padStart(3, "0")}`)]);
  };

  const submit = async () => {
    if (!ready || !cost) return;
    if (!confirming) { setConfirming(true); return; }
    setBusy(true);
    setError(null);
    try {
      await call<{ job: Job }>("POST", "/orders/run", { order, cap_usd: 0 });
      setItems([newItem("pic-001")]);
      setTitle("");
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
      <h2>สั่งทำภาพใหม่</h2>

      <h3 className="sub">โมเดล</h3>
      <div className="img-models" role="radiogroup" aria-label="โมเดล">
        {MODELS.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={m.id === modelId} className={`img-model ${m.id === modelId ? "img-model-on" : ""}`} onClick={() => pickModel(m.id)}>
            <span className="img-model-name">{m.name}</span>
            <span className="img-model-price">
              {Object.keys(m.sizes).map((s) => `${s} ${usd(pictureMicro(m, s, m.id === modelId ? thinking : m.defaultThinking))}`).join(" · ")}
            </span>
            <span className="img-model-note">{m.note}</span>
          </button>
        ))}
      </div>
      <p className="hint">ราคาต่อภาพเป็นค่าสูงสุดที่จองไว้ (คำบรรยายสั้น ไม่มีภาพอ้างอิง) ราคาจริงมักต่ำกว่านี้ ราคาของใบสั่งนี้ดูได้ด้านล่าง</p>

      <div className="field-row three">
        <label className="field">
          <span>ขนาด</span>
          <select value={size} onChange={(e) => setSize(e.target.value)}>
            {Object.keys(model.sizes).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="field">
          <span>สัดส่วน</span>
          <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
            {model.ratios.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="field">
          <span>การคิด</span>
          <select value={thinking} disabled={model.thinking.length === 0} onChange={(e) => setThinking(e.target.value as Thinking)}>
            {model.thinking.length === 0 ? <option value={thinking}>อัตโนมัติ</option> : model.thinking.map((t) => <option key={t} value={t}>{THINK_LABEL[t]}</option>)}
          </select>
        </label>
      </div>
      {model.transparent && (
        <label className="check">
          <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} />
          <span>พื้นหลังโปร่งใส (PNG) สำหรับไอคอนไอเท็มหรือตัวละครตัดพื้น อย่าเขียนว่าพื้นขาวในคำบรรยาย</span>
        </label>
      )}

      <label className="field">
        <span>สไตล์ภาพ (ใช้กับทุกภาพ)</span>
        <textarea rows={3} maxLength={STYLE_MAX} value={style} onChange={(e) => setStyle(e.target.value)} placeholder="เช่น ภาพวาดหมึกจีนแนวกำลังภายใน โทนหยกและดินเหลือง แสงขอบนุ่ม ไม่มีตัวอักษร ไม่มีลายน้ำ" />
      </label>

      <h3 className="sub">ภาพอ้างอิง ({refs.length}/{model.maxRefs})</h3>
      <p className="hint">ส่งไปกับทุกภาพ ช่วยให้หน้าตาตัวละคร สิ่งของ หรือสไตล์เหมือนกันทุกภาพ รูปใหญ่จะถูกย่อเหลือ {REF_EDGE} px ก่อนอัปโหลด</p>
      {refs.length > 0 && (
        <ul className="img-refs">
          {refs.map((r, i) => (
            <li key={r.key} className="img-ref">
              <img src={r.preview} alt={`ภาพอ้างอิง ${i + 1}`} />
              <select aria-label={`ชนิดของภาพอ้างอิง ${i + 1}`} value={r.label} onChange={(e) => setRefs((list) => list.map((x) => (x.key === r.key ? { ...x, label: e.target.value as Label } : x)))}>
                {(Object.keys(LABEL_TEXT) as Label[]).map((l) => <option key={l} value={l}>{LABEL_TEXT[l]}</option>)}
              </select>
              <button type="button" className="btn btn-small btn-danger" onClick={() => removeRef(r.key)}>เอาออก</button>
            </li>
          ))}
        </ul>
      )}
      {refs.length < model.maxRefs && (
        <label className="field">
          <span>{uploading ? "กำลังอัปโหลด…" : "เพิ่มภาพอ้างอิง"}</span>
          <input type="file" multiple accept={IMAGE_TYPES.join(",")} disabled={uploading} onChange={(e) => { void addRefs(e.target.files); e.target.value = ""; }} />
        </label>
      )}

      <h3 className="sub">รายการภาพ ({items.length}/{MAX_ITEMS} · รวม {pictures} ภาพ)</h3>
      <details className="img-bulk">
        <summary>วางหลายรายการพร้อมกัน</summary>
        <p className="hint">บรรทัดละหนึ่งภาพ เขียน "ชื่อไฟล์: คำบรรยาย" เพื่อตั้งชื่อเอง เช่น "sword-jade: ดาบหยกเขียววางบนผ้าไหม" ถ้าไม่ตั้ง ระบบตั้งให้เป็น pic-001, pic-002 ตามลำดับบรรทัด</p>
        <textarea rows={6} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={"hero-portrait: ภาพครึ่งตัวจอมยุทธหญิงถือกระบี่\nภาพฉากโรงเตี๊ยมกลางหุบเขายามพลบค่ำ"} />
        <div className="actions"><button type="button" className="btn" disabled={!bulk.trim()} onClick={addBulk}>เพิ่มลงรายการ</button></div>
      </details>
      <ol className="img-items">
        {items.map((it) => (
          <li key={it.uid} className="img-item">
            <div className="img-item-head">
              <input aria-label="ชื่อไฟล์" value={it.id} maxLength={40} aria-invalid={!ID_RE.test(it.id) || ids.filter((x) => x === it.id).length > 1} onChange={(e) => updateItem(it.uid, { id: e.target.value.toLowerCase() })} />
              <select aria-label="จำนวนแบบ" value={it.variants} onChange={(e) => updateItem(it.uid, { variants: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} แบบ</option>)}
              </select>
              <select aria-label="สัดส่วนของภาพนี้" value={it.ratio} onChange={(e) => updateItem(it.uid, { ratio: e.target.value })}>
                <option value="">{ratio}</option>
                {model.ratios.filter((r) => r !== ratio).map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <button type="button" className="btn btn-small" aria-label={`ลบ ${it.id}`} onClick={() => setItems(items.filter((x) => x.uid !== it.uid))}>✕</button>
            </div>
            <textarea aria-label={`คำบรรยายภาพ ${it.id}`} rows={2} maxLength={PROMPT_MAX} value={it.prompt} onChange={(e) => updateItem(it.uid, { prompt: e.target.value })} placeholder="ภาพนี้คืออะไร ท่าทาง มุมกล้อง ฉาก บรรยากาศ" />
          </li>
        ))}
      </ol>
      <div className="actions"><button type="button" className="btn" disabled={items.length >= MAX_ITEMS} onClick={addOne}>เพิ่มภาพ</button></div>

      <label className="field">
        <span>ชื่องาน (ไม่บังคับ)</span>
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={`ภาพ ${items.length} รายการ`} />
      </label>
      <label className="check">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        <span>บันทึกภาพลง repo ของเกมด้วย (กิ่ง forge/&lt;รหัสงาน&gt; โฟลเดอร์ forge/images/)</span>
      </label>

      <dl className="rows">
        <div className="row"><dt>จำนวนภาพ</dt><dd>{pictures} ภาพ ({items.length} รายการ)</dd></div>
        <div className="row"><dt><strong>ราคาสูงสุดของงานนี้</strong></dt><dd className="img-cost">{estimating ? "กำลังคำนวณ…" : cost ? <strong>{externalCost(cost)}</strong> : "—"}</dd></div>
        <div className="row"><dt>งบ Gemini เดือนนี้</dt><dd>{usage ? `ใช้ ${usd(usage.spent)} จาก ${usd(usage.cap)} · เหลือ ${usd(left ?? 0)}` : "—"}</dd></div>
      </dl>
      <p className="hint">ไม่ใช้งบ Claude ทุกครั้งที่เรียกจะจองราคาสูงสุดไว้ก่อน แล้วคิดตามที่ใช้จริง ภาพที่ Google ปฏิเสธเพราะเนื้อหายังเสียค่าส่วนที่ใช้ไป</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {problem && <p className="field-error">{problem}</p>}
      {confirming && cost && <Notice tone="warn">ยืนยันสั่งทำ {pictures} ภาพ ด้วย {model.name} ค่าใช้จ่ายสูงสุด {usd(cost.amount)} จากงบ Gemini</Notice>}
      <div className="actions">
        {confirming && <button type="button" className="btn" onClick={() => setConfirming(false)}>ยกเลิก</button>}
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={submit}>
          {busy ? "กำลังสั่งงาน…" : confirming && cost ? `ยืนยัน จ่ายสูงสุด ${usd(cost.amount)}` : cost ? `สั่งทำ ${pictures} ภาพ (สูงสุด ${usd(cost.amount)})` : "สั่งทำภาพ"}
        </button>
      </div>
    </section>
  );
}

function ImageJob({ job }: { job: Job }) {
  const count = ((job.params as { items?: { variants?: number }[] }).items ?? []).reduce((s, i) => s + (i.variants ?? 1), 0);
  const first = job.result?.files?.[0];
  return (
    <article className="card">
      <div className="card-head">
        <h2><a href={`#/results/${job.id}`}>{job.title}</a></h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">สั่งเมื่อ{timeAgo(job.proposed_at)} · {count} ภาพ{job.progress?.note ? ` · ${job.progress.note}` : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {job.result?.summary && <p className="summary">{job.result.summary}</p>}
      {first && <a href={`#/results/${job.id}`}><img className="img-thumb" src={fileUrl(first)} alt="ภาพแรกของงานนี้" loading="lazy" /></a>}
      <div className="actions"><a className="btn" href={`#/results/${job.id}`}>ดูผลลัพธ์</a></div>
    </article>
  );
}

export function Images() {
  const [repo, setRepo] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const jobs = usePolling(() => api.jobs().then((all) => all.filter((j) => j.type === "image.generate").slice(0, 20)), 20_000);

  const loadUsage = () =>
    call<{ services: Usage[] }>("GET", "/services/usage").then(
      (r) => setUsage(r.services.find((s) => s.service === "gemini") ?? null),
      () => setUsage(null),
    );
  useEffect(() => {
    api.settings().then(
      (s) => setRepo(s.settings.allowed_repos[0] ?? ""),
      (e: unknown) => setError(e instanceof ApiError ? e.message : "โหลดการตั้งค่าไม่สำเร็จ"),
    );
    void loadUsage();
  }, []);

  return (
    <>
      <PageTitle title="ภาพ" sub="ภาพฉาก ไอคอนไอเท็ม ภาพตัวละคร พื้นหลัง ทีละหลายร้อยภาพด้วย Gemini" />
      {error && <Notice tone="bad">{error}</Notice>}
      {repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <CreateForm repo={repo} usage={usage} onCreated={() => { jobs.reload(); void loadUsage(); }} />}
      <h2 className="section">งานภาพล่าสุด</h2>
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีงานภาพ</Empty>
        : jobs.data?.map((j) => <ImageJob key={j.id} job={j} />)}
    </>
  );
}
