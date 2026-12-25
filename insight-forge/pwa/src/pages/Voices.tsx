import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, call } from "../api";
import { externalCost, timeAgo } from "../format";
import { usePolling } from "../hooks";
import type { Estimate, FieldErrorView, Job } from "../types";
import { Empty, Loading, Notice, PageTitle, Progress, StatusChip } from "../ui";

/**
 * Voice lines: a cast of speakers, each with a Cartesia voice, and many
 * dialogue lines pasted in bulk ("ชื่อ: บทพูด"). Each line becomes one audio
 * file. Costs Cartesia credits (1 per character), never Claude spend.
 */

const TYPE = "voice.lines";
const MAX_LINES = 1000;
const MAX_CAST = 40;
const MAX_TEXT = 1500;
const NARRATOR = "ผู้บรรยาย";
const PAGE = 50;
const LANGUAGES: [string, string][] = [["th", "ไทย"], ["en", "อังกฤษ"], ["zh", "จีน"], ["ja", "ญี่ปุ่น"], ["ko", "เกาหลี"]];
const MODELS: [string, string][] = [["sonic-3.6", "Sonic 3.6 (ใหม่สุด)"], ["sonic-3.5", "Sonic 3.5"], ["sonic-3", "Sonic 3"]];
const SPEEDS: [string, string][] = [["", "ปกติ"], ["0.85", "ช้าลง"], ["0.7", "ช้ามาก"], ["1.15", "เร็วขึ้น"], ["1.3", "เร็วมาก"]];
const GENDER: Record<string, string> = { masculine: "ชาย", feminine: "หญิง", gender_neutral: "กลาง" };

interface Voice { id: string; name: string; description: string; gender: string; language: string; native: boolean }
interface CastRow { key: number; name: string; voice_id: string; speed: string }
/** A line points at its cast row by the row's key, so renaming a row never moves lines between speakers. */
interface LineRow { key: number; id: string; cast: number; text: string }
interface Usage { services: { service: string; unit: string; spent: number; cap: number }[] }
interface EstimateResult { valid: boolean; errors: FieldErrorView[]; estimate: Estimate | null }

let nextKey = 1;
const codePoints = (s: string) => [...s].length;
/** Same rule as the Worker: code points of the trimmed text, plus 1 per <break/>. */
const creditsOf = (s: string) => codePoints(s.trim()) + (s.match(/<break\b[^>]*\/>/gi)?.length ?? 0);

/**
 * "ชื่อ: บทพูด" per line; a line without a name goes to the narrator. A name
 * already in the cast is matched first (longest first). A colon with a digit
 * directly on both sides (a time or a ratio, 10:30, 16:9) is not a separator.
 */
function parseBulk(text: string, known: string[]): { speaker: string; text: string }[] {
  const names = [...new Set(known.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  return text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean).map((line) => {
    for (const name of names) {
      if (!line.startsWith(name)) continue;
      const k = /^\s*[:：]\s*(.+)$/.exec(line.slice(name.length));
      if (k) return { speaker: name, text: k[1]!.trim() };
    }
    const m = /^([^:：]{1,40})[:：]\s*(.+)$/.exec(line);
    const betweenDigits = m !== null && /\d$/.test(m[1]!) && /^\d/.test(line.slice(m[1]!.length + 1));
    return m && !betweenDigits ? { speaker: m[1]!.trim(), text: m[2]!.trim() } : { speaker: NARRATOR, text: line };
  });
}

function nextIds(existing: LineRow[], n: number): string[] {
  const used = new Set(existing.map((l) => l.id));
  let k = existing.reduce((max, l) => Math.max(max, Number(/^line-(\d+)$/.exec(l.id)?.[1] ?? 0)), 0);
  const out: string[] = [];
  while (out.length < n) {
    const id = `line-${String(++k).padStart(3, "0")}`;
    if (!used.has(id)) out.push(id);
  }
  return out;
}

function VoicePicker({ voices, value, onChange }: { voices: Voice[]; value: string; onChange: (id: string) => void }) {
  const native = voices.filter((v) => v.native);
  const others = voices.filter((v) => !v.native);
  const label = (v: Voice) => `${v.name} · ${GENDER[v.gender] ?? v.gender}${v.native ? "" : ` · ${v.language}`}`;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="เสียง" aria-invalid={!value}>
      <option value="">เลือกเสียง…</option>
      {native.length > 0 && <optgroup label="เสียงไทยแท้">{native.map((v) => <option key={v.id} value={v.id}>{label(v)}</option>)}</optgroup>}
      {others.length > 0 && <optgroup label="เสียงอื่น (สำเนียงต่างชาติ)">{others.map((v) => <option key={v.id} value={v.id}>{label(v)}</option>)}</optgroup>}
    </select>
  );
}

function OrderForm({ repo, onCreated }: { repo: string; onCreated: () => void }) {
  const [language, setLanguage] = useState("th");
  const [model, setModel] = useState("sonic-3.6");
  const [format, setFormat] = useState<"mp3" | "wav">("mp3");
  const [save, setSave] = useState(false);
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [cast, setCast] = useState<CastRow[]>([]);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [bulk, setBulk] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [usage, setUsage] = useState<{ spent: number; cap: number } | null>(null);
  const [est, setEst] = useState<EstimateResult | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    let current = true;
    setVoices(null);
    setVoiceError(null);
    call<{ voices: Voice[] }>("GET", `/voices?language=${language}`).then(
      (r) => { if (current) setVoices(r.voices); },
      (e: unknown) => { if (current) setVoiceError(e instanceof ApiError ? e.message : "โหลดรายชื่อเสียงไม่สำเร็จ"); },
    );
    return () => { current = false; };
  }, [language]);

  // A voice that is not in the new list (another language) is cleared, so the row counts as voiceless.
  useEffect(() => {
    if (!voices) return;
    const ids = new Set(voices.map((v) => v.id));
    const stale = (c: CastRow) => c.voice_id !== "" && !ids.has(c.voice_id);
    setCast((all) => (all.some(stale) ? all.map((c) => (stale(c) ? { ...c, voice_id: "" } : c)) : all));
  }, [voices]);

  const loadUsage = () =>
    call<Usage>("GET", "/services/usage").then(
      (r) => { const s = r.services.find((x) => x.service === "cartesia"); setUsage(s ? { spent: s.spent, cap: s.cap } : { spent: 0, cap: 0 }); },
      () => setUsage(null),
    );
  useEffect(() => { void loadUsage(); }, []);

  const voiceName = useMemo(() => new Map((voices ?? []).map((v) => [v.id, v.name])), [voices]);
  const rowOf = useMemo(() => new Map(cast.map((c) => [c.key, c])), [cast]);
  const usedKeys = useMemo(() => new Set(lines.map((l) => l.cast)), [lines]);

  const addLines = () => {
    const parsed = parseBulk(bulk, cast.map((c) => c.name));
    if (parsed.length === 0) return;
    const room = MAX_LINES - lines.length;
    const take = parsed.slice(0, room);
    const ids = nextIds(lines, take.length);
    const keyOf = new Map<string, number>();
    for (const c of cast) if (!keyOf.has(c.name.trim())) keyOf.set(c.name.trim(), c.key);
    const fresh: CastRow[] = [];
    for (const p of take) {
      if (keyOf.has(p.speaker)) continue;
      const row = { key: nextKey++, name: p.speaker, voice_id: "", speed: "" };
      keyOf.set(p.speaker, row.key);
      fresh.push(row);
    }
    setCast((c) => [...c, ...fresh]);
    setLines((l) => [...l, ...take.map((p, i) => ({ key: nextKey++, id: ids[i]!, cast: keyOf.get(p.speaker)!, text: p.text }))]);
    setBulk("");
    setError(parsed.length > room ? `เพิ่มได้อีก ${room} บท (สูงสุด ${MAX_LINES}) บทที่เกินถูกตัดออก` : null);
  };

  const setCastField = (key: number, patch: Partial<CastRow>) => setCast((c) => c.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const setLine = (key: number, patch: Partial<LineRow>) => setLines((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const totalChars = lines.reduce((s, l) => s + codePoints(l.text.trim()), 0);
  const credits = lines.reduce((s, l) => s + creditsOf(l.text), 0);
  const left = usage ? Math.max(0, usage.cap - usage.spent) : null;

  // Speaker names are read from the cast rows only here, when the order is built.
  const order = useMemo(() => {
    const used = cast.filter((c) => usedKeys.has(c.key));
    return {
      type: TYPE,
      title: `พากย์เสียง ${lines.length} บท`,
      repo,
      ref: "main",
      requested_by: "forge-app",
      max_cost_usd: 0,
      params: {
        model, language, format,
        cast: Object.fromEntries(used.map((c) => [c.name.trim(), { voice_id: c.voice_id, ...(c.speed ? { speed: Number(c.speed) } : {}) }])),
        lines: lines.map((l) => ({ id: l.id, speaker: rowOf.get(l.cast)?.name.trim() ?? "", text: l.text })),
        ...(save ? { save_to_repo: true } : {}),
      },
    };
  }, [cast, lines, usedKeys, rowOf, model, language, format, save, repo]);

  const names = cast.map((c) => c.name.trim());
  const voiceless = cast.filter((c) => usedKeys.has(c.key) && !c.voice_id).map((c) => c.name);
  const problem = lines.length === 0 ? "เพิ่มบทพูดอย่างน้อยหนึ่งบท"
    : !voices ? (voiceError ? "โหลดรายชื่อเสียงไม่สำเร็จ จึงตรวจเสียงของตัวละครไม่ได้" : "กำลังโหลดรายชื่อเสียง…")
    : lines.some((l) => !rowOf.has(l.cast)) ? "มีบทที่ไม่มีผู้พูด"
    : names.some((n) => n === "") ? "ตั้งชื่อตัวละครให้ครบ"
    : new Set(names).size !== names.length ? "ชื่อตัวละครซ้ำกัน"
    : cast.filter((c) => usedKeys.has(c.key)).length > MAX_CAST ? `ตัวละครได้สูงสุด ${MAX_CAST} ตัว`
    : voiceless.length > 0 ? `เลือกเสียงให้ ${voiceless.join(", ")} ก่อน`
    : lines.some((l) => l.text.trim() === "") ? "มีบทที่ว่างอยู่"
    : lines.some((l) => codePoints(l.text.trim()) > MAX_TEXT) ? `บทพูดยาวได้ไม่เกิน ${MAX_TEXT} ตัวอักษรต่อบท`
    : null;

  // The Worker's estimate is the exact ceiling; ask for it whenever the order settles.
  const orderJson = JSON.stringify(order);
  useEffect(() => {
    setConfirming(false);
    if (problem) { setEst(null); return; }
    const mine = ++seq.current;
    setEstimating(true);
    const t = setTimeout(() => {
      call<EstimateResult>("POST", "/orders/estimate", { order }).then(
        (r) => { if (mine === seq.current) { setEst(r); setEstimating(false); } },
        (e: unknown) => { if (mine === seq.current) { setEst(null); setEstimating(false); setError(e instanceof ApiError ? e.message : "คำนวณราคาไม่สำเร็จ"); } },
      );
    }, 500);
    return () => clearTimeout(t);
  }, [orderJson, problem]);

  const ext = est?.estimate?.external?.find((e) => e.service === "cartesia");
  const worst = ext?.amount ?? null;
  const blocked = problem ?? (estimating || !est ? "กำลังคำนวณราคา…"
    : !est.valid ? `ใบสั่งไม่ถูกต้อง: ${est.errors.slice(0, 3).map((e) => `${e.field} ${e.message}`).join("; ")}`
    : worst === null ? "คำนวณราคาไม่ได้"
    : left === null ? "อ่านเครดิตที่เหลือของเดือนนี้ไม่ได้"
    : worst > left ? `เครดิต Cartesia เดือนนี้เหลือ ${left.toLocaleString("th-TH")} ไม่พอ (ต้องใช้สูงสุด ${worst.toLocaleString("th-TH")})`
    : null);

  const submit = async () => {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      await call<{ job: Job }>("POST", "/orders/run", { order, cap_usd: 0 });
      setLines([]);
      setConfirming(false);
      onCreated();
      void loadUsage();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สั่งงานไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>สั่งพากย์เสียง</h2>
      <p className="hint">กำหนดตัวละครกับเสียงของแต่ละตัว แล้ววางบทพูดทีละบรรทัด หนึ่งบทได้ไฟล์เสียงหนึ่งไฟล์ คิด 1 เครดิตต่อตัวอักษร ไม่ใช้งบ Claude</p>

      <div className="field-row three">
        <label className="field">
          <span>ภาษา</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field">
          <span>รุ่นเสียง</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field">
          <span>ไฟล์</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as "mp3" | "wav")}>
            <option value="mp3">MP3 (เล็ก ใช้ในเกม)</option>
            <option value="wav">WAV (ใหญ่ ไว้ตัดต่อ)</option>
          </select>
        </label>
      </div>

      <h3 className="sub">ตัวละคร ({cast.length})</h3>
      {voiceError && <Notice tone="bad">{voiceError}</Notice>}
      {!voices && !voiceError && <Loading />}
      {voices && cast.length === 0 && <p className="hint">ตัวละครจะถูกเพิ่มให้เองจากชื่อหน้าเครื่องหมาย : ตอนวางบท หรือกดเพิ่มเอง</p>}
      <ul className="voice-cast">
        {cast.map((c) => {
          const count = lines.filter((l) => l.cast === c.key).length;
          return (
            <li key={c.key} className={`voice-cast-row ${count > 0 && !c.voice_id ? "voice-missing" : ""}`}>
              <input value={c.name} maxLength={40} aria-label="ชื่อตัวละคร" placeholder="ชื่อตัวละคร" onChange={(e) => setCastField(c.key, { name: e.target.value })} />
              {voices ? <VoicePicker voices={voices} value={c.voice_id} onChange={(voice_id) => setCastField(c.key, { voice_id })} /> : <select disabled><option>…</option></select>}
              <div className="voice-cast-foot">
                <select value={c.speed} aria-label="ความเร็ว" onChange={(e) => setCastField(c.key, { speed: e.target.value })}>
                  {SPEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <span className="hint">{count} บท</span>
                <button type="button" className="btn btn-small" disabled={count > 0} onClick={() => setCast((all) => all.filter((x) => x.key !== c.key))}
                  aria-label={`ลบ ${c.name}`}>ลบ</button>
              </div>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn" disabled={cast.length >= MAX_CAST} onClick={() => setCast((c) => [...c, { key: nextKey++, name: "", voice_id: "", speed: "" }])}>+ เพิ่มตัวละคร</button>

      <h3 className="sub">บทพูด ({lines.length}/{MAX_LINES})</h3>
      <label className="field">
        <span>วางบทหลายบรรทัด</span>
        <textarea rows={6} value={bulk} onChange={(e) => setBulk(e.target.value)}
          placeholder={"หลี่เฟย: ท่านจอมยุทธ์ โปรดหยุดก่อน\nเหมย: ข้าไม่มีเวลาให้เจ้า\nสายลมพัดผ่านหุบเขา"} />
      </label>
      <p className="hint">หนึ่งบรรทัดต่อหนึ่งบท ขึ้นต้นด้วย "ชื่อตัวละคร:" บรรทัดที่ไม่มีชื่อเป็นของ{NARRATOR} ใส่ {'<break time="500ms"/>'} เพื่อเว้นจังหวะ</p>
      <button type="button" className="btn" disabled={!bulk.trim() || lines.length >= MAX_LINES} onClick={addLines}>เพิ่มบทจากข้อความ</button>

      {lines.length > 0 && (
        <ol className="voice-lines">
          {lines.slice(0, shown).map((l) => {
            const n = codePoints(l.text.trim());
            return (
              <li key={l.key} className="voice-line">
                <div className="voice-line-head">
                  <code>{l.id}</code>
                  <select value={l.cast} aria-label={`ผู้พูดของ ${l.id}`} onChange={(e) => setLine(l.key, { cast: Number(e.target.value) })}>
                    {cast.map((c) => <option key={c.key} value={c.key}>{c.name || "(ไม่มีชื่อ)"}{c.voice_id ? ` · ${voiceName.get(c.voice_id) ?? ""}` : ""}</option>)}
                  </select>
                  <button type="button" className="btn btn-small" aria-label={`ลบ ${l.id}`} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}>✕</button>
                </div>
                <textarea rows={2} value={l.text} aria-label={`บทพูด ${l.id}`} aria-invalid={n === 0 || n > MAX_TEXT} onChange={(e) => setLine(l.key, { text: e.target.value })} />
                <span className={`voice-count ${n > MAX_TEXT ? "field-error" : "hint"}`}>{n.toLocaleString("th-TH")} ตัวอักษร</span>
              </li>
            );
          })}
        </ol>
      )}
      {lines.length > shown && <button type="button" className="btn" onClick={() => setShown((s) => s + PAGE)}>แสดงเพิ่ม ({lines.length - shown})</button>}
      {lines.length > 0 && <button type="button" className="btn btn-danger" onClick={() => setLines([])}>ล้างบททั้งหมด</button>}

      <label className="check">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        <span>บันทึกไฟล์เสียงลง repo ของเกมด้วย (กิ่ง forge/ แยก ไม่แตะ main)</span>
      </label>

      <dl className="rows">
        <div className="row"><dt>ตัวอักษรรวม</dt><dd>{totalChars.toLocaleString("th-TH")}</dd></div>
        <div className="row"><dt>เครดิตที่คิดเอง</dt><dd>{credits.toLocaleString("th-TH")} เครดิต</dd></div>
        <div className="row"><dt><strong>ราคาสูงสุดจากเซิร์ฟเวอร์</strong></dt><dd><strong>{ext ? externalCost(ext) : estimating ? "กำลังคำนวณ…" : "-"}</strong></dd></div>
        <div className="row"><dt>เครดิต Cartesia เดือนนี้</dt><dd>{usage ? `ใช้ ${usage.spent.toLocaleString("th-TH")} จาก ${usage.cap.toLocaleString("th-TH")} เหลือ ${left!.toLocaleString("th-TH")}` : "-"}</dd></div>
      </dl>
      <p className="hint">ราคาสูงสุดคือเพดานของงานนี้ด้วย บทที่ล้มเหลวส่วนใหญ่ไม่คิดเครดิต ยกเว้นบทที่ Cartesia คิดเงินไปแล้ว (เสียงว่างหรือขาดกลางทาง การเชื่อมต่อหลุด หรือเก็บไฟล์ไม่สำเร็จ)</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {blocked && lines.length > 0 && <p className="field-error">{blocked}</p>}

      {confirming && worst !== null && !blocked ? (
        <div className="voice-confirm">
          <Notice tone="warn">ยืนยันพากย์ {lines.length.toLocaleString("th-TH")} บท ใช้เครดิต Cartesia สูงสุด {worst.toLocaleString("th-TH")} เครดิต{save ? " และบันทึกลง repo" : ""}</Notice>
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>ยกเลิก</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "กำลังสั่งงาน…" : "ยืนยัน สั่งพากย์"}</button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="btn btn-primary" disabled={!!blocked} onClick={() => setConfirming(true)}>
            {worst !== null && !blocked ? `สั่งพากย์ (สูงสุด ${worst.toLocaleString("th-TH")} เครดิต)` : "สั่งพากย์"}
          </button>
        </div>
      )}
    </section>
  );
}

function VoiceJob({ job }: { job: Job }) {
  const n = Array.isArray((job.params as { lines?: unknown[] }).lines) ? (job.params as { lines: unknown[] }).lines.length : 0;
  const ext = job.estimate?.external?.find((e) => e.service === "cartesia");
  return (
    <article className="card">
      <div className="card-head">
        <h2>{job.title}</h2>
        <StatusChip status={job.status} />
      </div>
      <p className="hint">สั่งเมื่อ{timeAgo(job.proposed_at)} · {n.toLocaleString("th-TH")} บท{ext ? ` · ${externalCost(ext)}` : ""}{job.progress?.note ? ` · ${job.progress.note}` : ""}</p>
      {job.status === "running" && <Progress job={job} />}
      {job.error && <Notice tone="bad">{job.error}</Notice>}
      {job.result?.summary && <p className="summary">{job.result.summary}</p>}
      <div className="actions"><a className="btn" href={`#/results/${job.id}`}>ฟังผลลัพธ์</a></div>
    </article>
  );
}

export function Voices() {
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
      <PageTitle title="เสียงพากย์" sub="บทพูดจำนวนมาก แต่ละตัวละครมีเสียงของตัวเอง ภาษาไทยเป็นค่าเริ่มต้น" />
      {error && <Notice tone="bad">{error}</Notice>}
      {repo === null ? (!error && <Loading />)
        : repo === "" ? <Notice tone="warn">เพิ่ม repo ในหน้าตั้งค่าก่อน งานทุกงานต้องผูกกับ repo หนึ่งตัว</Notice>
        : <OrderForm repo={repo} onCreated={jobs.reload} />}
      <h2 className="section">งานพากย์ล่าสุด</h2>
      {jobs.error && <Notice tone="bad">{jobs.error}</Notice>}
      {jobs.loading && !jobs.data ? <Loading />
        : jobs.data && jobs.data.length === 0 ? <Empty>ยังไม่มีงานพากย์</Empty>
        : jobs.data?.slice(0, 20).map((j) => <VoiceJob key={j.id} job={j} />)}
    </>
  );
}
