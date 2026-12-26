import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { MODEL_LABEL, usd, usdRange } from "../format";
import type { FieldErrorView, OrderDraft, OrderEstimate } from "../types";
import { handOff } from "../media/handoff";
import { DEFAULT_FORM, DELIVERABLES, known, label as optionLabel, LANGUAGES, MAX_LANGUAGES } from "../media/promoOrder";

/** Drafts the owner finishes on a media page, where the model, references and service cost are chosen. */
const MEDIA_PAGE: Record<string, { label: string; href: string }> = {
  "image.generate": { label: "ภาพ", href: "#/images" },
  "prop.model": { label: "โมเดล 3 มิติ", href: "#/props" },
  "seo.audit": { label: "วิเคราะห์ SEO", href: "#/seo" },
  "trend.report": { label: "รายงานเทรนด์", href: "#/trends" },
  "promo.kit": { label: "ชุดโปรโมทเกม", href: "#/promo" },
};
import { Notice, PageTitle } from "../ui";
import { Schedules } from "./Schedules";

const MODELS = ["haiku", "sonnet", "opus", "fable"];
const DRAFT_KEY = "forge-order-draft";

interface Saved {
  request: string;
  draft: OrderDraft | null;
  warnings: string[];
}

function load(): Saved {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) return JSON.parse(raw) as Saved;
  } catch {
    // Private mode or cleared storage: start empty.
  }
  return { request: "", draft: null, warnings: [] };
}

function save(s: Saved): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(s));
  } catch {
    // Nothing to do: the draft simply is not kept across reloads.
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const clip = (t: string, n = 140) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** A short list of drafted lines, at most five, with a count of the rest. */
function Preview({ lines }: { lines: { key: string; head?: string; text: string }[] }) {
  if (lines.length === 0) return null;
  return (
    <>
      <ol className="items">
        {lines.slice(0, 5).map((l) => <li key={l.key}>{l.head && <strong>{l.head} </strong>}<span className="hint">{clip(l.text)}</span></li>)}
      </ol>
      {lines.length > 5 && <p className="hint">และอีก {lines.length - 5} รายการ</p>}
    </>
  );
}

/**
 * What a media draft holds, read by its type: an SEO audit has a site and
 * keywords, a trend report a focus and topics, a promo kit a game, languages
 * and deliverables, image and prop jobs a list of items. Params come from the planner or from localStorage, so every field is
 * checked before it is read.
 */
function MediaDraftSummary({ draft, label }: { draft: OrderDraft; label: string }) {
  const raw = (draft.params ?? {}) as unknown as Record<string, unknown>;
  if (draft.type === "seo.audit") {
    const keywords = strList(raw.keywords);
    return (
      <>
        <p>ร่างเป็นงาน{label} เว็บไซต์ <strong>{str(raw.url) || "-"}</strong> คีย์เวิร์ด {keywords.length} คำ ปรับจำนวนหน้า ความลึก และดูราคาต่อในหน้า{label}</p>
        <Preview lines={keywords.map((k, i) => ({ key: `k${i}`, text: k }))} />
      </>
    );
  }
  if (draft.type === "trend.report") {
    const focus = str(raw.focus);
    const topics = strList(raw.topics);
    return (
      <>
        <p>ร่างเป็นงาน{label} หัวข้อเพิ่มเติม {topics.length} หัวข้อ เลือกตลาด แพลตฟอร์ม และดูราคาต่อในหน้า{label}</p>
        {focus && <p className="hint">สถานการณ์ของทีม: {clip(focus, 300)}</p>}
        <Preview lines={topics.map((t, i) => ({ key: `t${i}`, text: t }))} />
      </>
    );
  }
  if (draft.type === "promo.kit") {
    const game = (raw.game && typeof raw.game === "object" ? raw.game : {}) as Record<string, unknown>;
    // Read the draft as the promo page will, so the names and the count match what gets ordered there.
    const languages = known(raw.languages, LANGUAGES, MAX_LANGUAGES);
    const deliverables = known(raw.deliverables, DELIVERABLES);
    const langText = (languages ?? DEFAULT_FORM.languages).map((l) => optionLabel(LANGUAGES, l)).join(", ");
    return (
      <p>ร่างเป็นงาน{label} เกม <strong>{str(game.name) || "-"}</strong> ภาษา {languages ? langText : `ค่าเริ่มต้น (${langText})`} สื่อ {deliverables ? `${deliverables.length} อย่าง` : `ชุดเริ่มต้น ${DEFAULT_FORM.deliverables.length} อย่าง`} ตรวจข้อมูลเกมและดูราคาต่อในหน้า{label}</p>
    );
  }
  const items = (Array.isArray(raw.items) ? raw.items : []) as { id?: unknown; prompt?: unknown }[];
  return (
    <>
      <p>ร่างเป็นงาน{label} {items.length} ชิ้น เลือกโมเดล ขนาด ภาพอ้างอิง และดูราคาต่อในหน้า{label}</p>
      <Preview lines={items.map((it, i) => ({ key: `i${i}`, head: str(it?.id), text: str(it?.prompt) }))} />
    </>
  );
}

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : "เกิดข้อผิดพลาด ลองใหม่อีกครั้ง");

export function Order() {
  const initial = load();
  const [request, setRequest] = useState(initial.request);
  const [draft, setDraft] = useState<OrderDraft | null>(initial.draft);
  const [warnings, setWarnings] = useState<string[]>(initial.warnings);
  const [planCost, setPlanCost] = useState<number | null>(null);
  const [estimate, setEstimate] = useState<OrderEstimate | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrorView[]>([]);
  const [cap, setCap] = useState("");
  const [busy, setBusy] = useState<"" | "plan" | "estimate" | "run">("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [hour, setHour] = useState(7);
  const [scheduleCap, setScheduleCap] = useState("");
  const [scheduleSaved, setScheduleSaved] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => save({ request, draft, warnings }), [request, draft, warnings]);

  // Any edit invalidates the last price.
  const edit = (next: OrderDraft) => {
    setDraft(next);
    setEstimate(null);
  };

  const plan = async () => {
    setBusy("plan");
    setError(null);
    setDone(null);
    try {
      const r = await api.plan(request);
      setDraft(r.order);
      setWarnings(r.warnings);
      setPlanCost(r.plan_cost_usd);
      setEstimate(null);
      setFieldErrors([]);
      if (r.feasible) await price(r.order);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const price = async (d: OrderDraft | null = draft) => {
    if (!d) return;
    setBusy("estimate");
    setError(null);
    try {
      const r = await api.estimateOrder(d);
      setFieldErrors(r.errors);
      setEstimate(r.valid ? r : null);
      if (r.valid) setCap((r.default_cap_micro / 1_000_000).toFixed(2));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const run = async () => {
    if (!draft || !estimate) return;
    setBusy("run");
    setError(null);
    try {
      const job = await api.runOrder(draft, Number(cap));
      setDone(job.id);
      setDraft(null);
      setWarnings([]);
      setEstimate(null);
      setRequest("");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const saveSchedule = async () => {
    if (!draft) return;
    setBusy("run");
    setError(null);
    try {
      const capNumber = scheduleCap.trim() === "" ? undefined : Number(scheduleCap);
      const r = await api.createSchedule(draft, draft.title, hour, capNumber);
      setScheduleSaved(`บันทึก "${r.schedule.name}" แล้ว รันทุกวัน ${String(hour).padStart(2, "0")}:00 น. เพดานต่อรอบ ${usd(r.schedule.cap_micro)}`);
      setDraft(null);
      setWarnings([]);
      setEstimate(null);
      setRequest("");
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const p = draft?.params;
  const searches = p?.web_search?.max_uses ?? 0;
  const isScene = draft?.type === "scene.threejs";
  const media = draft ? MEDIA_PAGE[draft.type] : undefined;
  const capNum = Number(cap);
  const capValid = cap.trim() !== "" && Number.isFinite(capNum) && capNum >= 0;
  const setParam = (patch: Partial<NonNullable<typeof p>>) => draft && p && edit({ ...draft, params: { ...p, ...patch } });

  return (
    <>
      <PageTitle title="สั่งงาน" sub="พิมพ์สิ่งที่ต้องการ Forge จะร่างใบสั่งงานให้ แก้ได้ก่อนรัน" />
      {done && (
        <Notice tone="ok">
          เริ่มงานแล้ว จะได้อีเมลเมื่องานจบ <a href="#/jobs">ดูความคืบหน้า</a>
        </Notice>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      {scheduleSaved && <Notice tone="ok">{scheduleSaved}</Notice>}

      <section className="card">
        <label className="field">
          <span>ต้องการให้ Forge ทำอะไร</span>
          <textarea
            rows={5}
            maxLength={4000}
            value={request}
            placeholder="เช่น ค้นข้อมูลว่าผู้เล่นชอบเกมแนวกำลังภายในแบบไหน 15 หัวข้อ ใช้ Sonnet งบไม่เกิน $3"
            onChange={(e) => setRequest(e.target.value)}
          />
        </label>
        <p className="hint">ระบุงบหรือโมเดลในคำขอได้ การร่างใช้ Sonnet หนึ่งครั้ง ราว 1–5 เซนต์</p>
        <div className="actions">
          <button className="btn btn-primary" disabled={busy !== "" || request.trim() === ""} onClick={plan}>
            {busy === "plan" ? "กำลังร่าง… (ราว 10–60 วินาที)" : draft ? "ร่างใหม่" : "ร่างใบสั่งงาน"}
          </button>
        </div>
      </section>

      {draft && p && media && (
        <section className="card">
          <h2>{draft.title}</h2>
          {warnings.length > 0 && (
            <Notice tone="warn">
              <ul className="warn-list">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </Notice>
          )}
          <MediaDraftSummary draft={draft} label={media.label} />
          <div className="actions">
            <button className="btn btn-primary" onClick={() => { handOff(draft); location.hash = media.href; }}>
              เปิดในหน้า{media.label}
            </button>
            <button className="btn" onClick={() => { setDraft(null); setWarnings([]); }}>ทิ้งร่างนี้</button>
          </div>
        </section>
      )}

      {draft && p && !media && (
        <section className="card">
          <h2>ใบสั่งงาน</h2>
          {planCost !== null && <p className="hint">ค่าร่าง {usd(Math.round(planCost * 1_000_000))}</p>}
          {warnings.length > 0 && (
            <Notice tone="warn">
              <ul className="warn-list">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </Notice>
          )}

          <label className="field">
            <span>ชื่องาน</span>
            <input type="text" value={draft.title} maxLength={200} onChange={(e) => edit({ ...draft, title: e.target.value })} />
          </label>

          <label className="field">
            <span>โมเดล</span>
            <select value={p.model} onChange={(e) => setParam({ model: e.target.value })}>
              {MODELS.map((m) => <option key={m} value={m}>{MODEL_LABEL[m] ?? m}</option>)}
            </select>
          </label>
          {isScene ? (
            <>
              <p className="hint">งานนี้สร้างฉาก 3 มิติด้วย three.js ชิ้นละหนึ่งฉาก ดูแบบหมุนได้ในแท็บผลลัพธ์</p>
              <div className="field-row">
                <label className="field">
                  <span>ความยาวโค้ดสูงสุด</span>
                  <input type="number" inputMode="numeric" min={4000} max={64000} step={1000} value={p.max_tokens}
                    onChange={(e) => setParam({ max_tokens: Number(e.target.value) })} />
                </label>
                <label className="field">
                  <span>รอบตรวจด้วยภาพ</span>
                  <select value={p.review_rounds ?? 1} onChange={(e) => setParam({ review_rounds: Number(e.target.value) })}>
                    <option value={0}>ไม่ตรวจ</option>
                    <option value={1}>1 รอบ</option>
                    <option value={2}>2 รอบ</option>
                  </select>
                </label>
              </div>
              <p className="hint">แต่ละรอบ Forge ถ่ายภาพฉาก ให้โมเดลดูแล้วแก้เอง ค่าใช้จ่ายเพิ่มราวเท่าตัวต่อรอบ</p>
              <label className="field">
                <span>แนวศิลป์ร่วม (ใช้กับทุกฉาก)</span>
                <textarea rows={5} value={p.style ?? ""} onChange={(e) => setParam({ style: e.target.value })} />
              </label>
            </>
          ) : (
            <>
          <div className="field-row">
              <label className="field">
                <span>ความยาวคำตอบสูงสุด</span>
                <input type="number" inputMode="numeric" min={256} max={16000} step={500} value={p.max_tokens}
                  onChange={(e) => setParam({ max_tokens: Number(e.target.value) })} />
              </label>
              <label className="field">
                <span>ค้นเว็บต่อชิ้น</span>
                <input type="number" inputMode="numeric" min={0} max={10} value={searches}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    const rest = { ...p };
                    delete rest.web_search;
                    edit({ ...draft, params: n > 0 ? { ...rest, web_search: { max_uses: n } } : rest });
                  }} />
              </label>
            </div>
  
            <label className="check">
              <input type="checkbox" checked={p.summary !== undefined}
                onChange={(e) => {
                  const rest = { ...p };
                  delete rest.summary;
                  edit({ ...draft, params: e.target.checked ? { ...rest, summary: {} } : rest });
                }} />
              <span>สรุปรวมผลทุกชิ้นเมื่อจบ (เพิ่มอีกหนึ่งคำขอด้วย Sonnet)</span>
            </label>
            {p.summary !== undefined && (
              <label className="field">
                <span>ต้องการสรุปแบบไหน</span>
                <textarea rows={2} maxLength={4000} value={p.summary.instructions ?? ""} placeholder="เว้นว่าง = สรุปเป็นข้อ ๆ 10 ถึง 20 ข้อ เรียงจากสำคัญที่สุด"
                  onChange={(e) => setParam({ summary: e.target.value.trim() === "" ? {} : { instructions: e.target.value } })} />
              </label>
            )}
  
            <label className="field">
              <span>คำสั่งร่วม (ใช้กับทุกชิ้น)</span>
              <textarea rows={6} value={p.system ?? ""} onChange={(e) => setParam({ system: e.target.value })} />
            </label>
            </>
          )}

          <h2>ชิ้นงาน ({p.items.length})</h2>
          <ol className="items">
            {p.items.map((it, i) => (
              <li key={i} className="item">
                <div className="item-head">
                  <input type="text" aria-label="รหัสชิ้นงาน" value={it.id}
                    onChange={(e) => setParam({ items: p.items.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)) })} />
                  <button className="btn btn-small" onClick={() => setParam({ items: p.items.filter((_, j) => j !== i) })}>ลบ</button>
                </div>
                <textarea rows={3} aria-label="โจทย์ของชิ้นนี้" value={it.prompt}
                  onChange={(e) => setParam({ items: p.items.map((x, j) => (j === i ? { ...x, prompt: e.target.value } : x)) })} />
              </li>
            ))}
          </ol>
          <div className="actions">
            <button className="btn" disabled={p.items.length >= 100}
              onClick={() => setParam({ items: [...p.items, { id: `item-${String(p.items.length + 1).padStart(2, "0")}`, prompt: "" }] })}>
              เพิ่มชิ้นงาน
            </button>
          </div>

          {fieldErrors.length > 0 && (
            <Notice tone="bad">
              <ul className="warn-list">{fieldErrors.map((f, i) => <li key={i}>{f.field ? `${f.field}: ` : ""}{f.message}</li>)}</ul>
            </Notice>
          )}

          {estimate ? (
            <>
              <dl className="rows">
                <div className="row"><dt>จำนวนคำขอ</dt><dd>{estimate.estimate.requests}</dd></div>
                <div className="row"><dt>ราคาประเมิน</dt><dd>{usdRange(estimate.estimate.min_micro, estimate.estimate.max_micro)}</dd></div>
              </dl>
              <label className="field">
                <span>เพดานงบของงานนี้ (USD)</span>
                <input type="number" inputMode="decimal" min="0" step="0.01" value={cap} onChange={(e) => setCap(e.target.value)} aria-invalid={!capValid} />
              </label>
              {capValid && capNum * 1_000_000 < estimate.estimate.max_micro && (
                <p className="hint">เพดานต่ำกว่าราคาประเมินสูงสุด งานอาจไม่เริ่ม หรือหยุดเมื่อถึงเพดาน</p>
              )}
              <div className="actions">
                <button className="btn btn-primary" disabled={busy !== "" || !capValid} onClick={run}>
                  {busy === "run" ? "กำลังเริ่ม…" : `ยืนยันและรัน เพดาน ${capValid ? usd(Math.round(capNum * 1_000_000)) : "-"}`}
                </button>
              </div>

              <details className="schedule-form">
                <summary>หรือบันทึกเป็นรายงานทุกวัน</summary>
                <p className="hint">Forge จะรันงานนี้เองทุกวันและส่งรายงานทางอีเมล แต่ละรอบเห็นรายงานของเมื่อวาน จึงเน้นสิ่งที่ใหม่ ไม่ต้องกดอนุมัติทีละรอบ</p>
                <div className="field-row">
                  <label className="field">
                    <span>เวลา (ไทย)</span>
                    <select value={hour} onChange={(e) => setHour(Number(e.target.value))}>
                      {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span>เพดานต่อรอบ (USD)</span>
                    <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="อัตโนมัติ" value={scheduleCap} onChange={(e) => setScheduleCap(e.target.value)} />
                  </label>
                </div>
                <p className="hint">เว้นว่างเพดาน = ราคาสูงสุดของหนึ่งรอบ × ตัวคูณในหน้าตั้งค่า ค่าใช้จ่ายต่อเดือนราว 30 เท่าของค่าจริงต่อรอบ</p>
                <div className="actions">
                  <button className="btn" disabled={busy !== ""} onClick={saveSchedule}>บันทึกเป็นรายงานทุกวัน</button>
                </div>
              </details>
            </>
          ) : (
            <div className="actions">
              <button className="btn btn-primary" disabled={busy !== "" || p.items.length === 0} onClick={() => price()}>
                {busy === "estimate" ? "กำลังประเมิน…" : "ประเมินราคา"}
              </button>
            </div>
          )}
          <div className="actions">
            <button className="btn" disabled={busy !== ""} onClick={() => { setDraft(null); setWarnings([]); setEstimate(null); setFieldErrors([]); }}>
              ทิ้งร่างนี้
            </button>
          </div>
        </section>
      )}
      <Schedules refreshKey={refreshKey} />
    </>
  );
}
