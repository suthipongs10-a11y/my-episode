import { useEffect, useRef, useState } from "react";
import { ApiError, api, fileUrl } from "../api";
import { medianCut, type RGB } from "../sprite/pixel";
import { DIRS, SpriteRig, type SwordOptions } from "../sprite/render";
import { buildSheets, sheetPng, spritesJson, type ClipPlan, type Sheets } from "../sprite/sheet";
import { zip } from "../sprite/zip";
import type { SpriteManifest } from "../types";
import { Loading, Notice, PageTitle } from "../ui";

/**
 * The sprite studio: loads a rigged character and its clips, renders them in
 * 8 directions, pixelizes them and exports sprite sheets. Everything runs in
 * the browser; nothing here costs credits.
 */

/** File names and frame ranges the knight prototype settled on, by library id. */
const KNOWN: Record<string, Partial<ClipPlan>> = {
  "89": { name: "idle", loop: true, frames: 8 },
  "0": { name: "idle", loop: true, frames: 8 },
  walk: { name: "walk", loop: true, frames: 8 },
  run: { name: "run", loop: true, frames: 8 },
  "4": { name: "slash", frames: 10 },
  "97": { name: "slash_diag_left", frames: 10, from: 0.1, to: 0.85 },
  "219": { name: "slash_diag_right", frames: 9 },
  "86": { name: "jump_slash", frames: 12, from: 0.2, to: 0.62, lock: true },
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "clip";

function defaultPlan(c: SpriteManifest["clips"][number]): ClipPlan {
  const k = KNOWN[c.id] ?? {};
  const loop = k.loop ?? false;
  return { id: c.id, name: k.name ?? slug(c.name), frames: k.frames ?? (loop ? 8 : 10), loop, from: k.from ?? 0, to: k.to ?? 1, lock: k.lock ?? false, fps: loop ? 12 : 14 };
}

/** Plays a plan's cells: the 8 directions in a compass, enlarged with hard pixels. */
function Compass({ sheets, index, fps }: { sheets: Sheets; index: number; fps: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { w, h } = sheets.cell;
    const z = Math.max(1, Math.min(4, Math.floor(260 / Math.max(w, h))));
    // NW N NE / W - E / SW S SE
    const at: Record<number, [number, number]> = { 3: [0, 0], 4: [1, 0], 5: [2, 0], 2: [0, 1], 6: [2, 1], 1: [0, 2], 0: [1, 2], 7: [2, 2] };
    canvas.width = w * 3 * z;
    canvas.height = h * 3 * z;
    const g = canvas.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    const tiles = sheets.cells[index]!.map((row) => row.map((img) => {
      const c = new OffscreenCanvas(w, h);
      c.getContext("2d")!.putImageData(img, 0, 0);
      return c;
    }));
    let f = 0;
    const draw = () => {
      g.clearRect(0, 0, canvas.width, canvas.height);
      tiles.forEach((row, d) => {
        const [cx, cy] = at[d]!;
        const tile = row[f % row.length]!;
        g.drawImage(tile, cx * w * z, cy * h * z, w * z, h * z);
      });
      f++;
    };
    draw();
    const timer = setInterval(draw, 1000 / fps);
    return () => clearInterval(timer);
  }, [sheets, index, fps]);
  return <canvas ref={ref} className="compass" aria-label="ตัวอย่างสไปรต์ 8 ทิศ" />;
}

function num(v: string, lo: number, hi: number, fallback: number) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

export function Studio({ jobId }: { jobId: string }) {
  const [manifest, setManifest] = useState<SpriteManifest | null>(null);
  const [rig, setRig] = useState<SpriteRig | null>(null);
  const [srcPalette, setSrcPalette] = useState<ImageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<(ClipPlan & { on: boolean })[]>([]);
  const [selected, setSelected] = useState(0);
  const [elevation, setElevation] = useState(35);
  const [standHeight, setStandHeight] = useState(100);
  const [colors, setColors] = useState(40);
  const [outline, setOutline] = useState(true);
  const [sword, setSword] = useState<SwordOptions>({ on: false, rot: [0, 0, -90], pos: [0, 0.08, 0], length: 0.95 });
  const [preview, setPreview] = useState<{ sheets: Sheets; fps: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const raw = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    let loaded: SpriteRig | null = null;
    (async () => {
      const m = await api.spriteManifest(jobId);
      if (!alive) return;
      setManifest(m);
      setPlans(m.clips.map((c) => ({ ...defaultPlan(c), on: true })));
      const img = await fetch(fileUrl(m.image), { credentials: "include" }).then((r) => r.blob()).then(createImageBitmap);
      const c = new OffscreenCanvas(img.width, img.height);
      c.getContext("2d")!.drawImage(img, 0, 0);
      if (alive) setSrcPalette(c.getContext("2d")!.getImageData(0, 0, img.width, img.height));
      loaded = await SpriteRig.load(fileUrl(m.character), m.clips.map((cl) => ({ id: cl.id, url: fileUrl(cl.key) })), m.height_m);
      if (alive) setRig(loaded);
      else loaded.dispose();
    })().catch((e: unknown) => alive && setError(e instanceof ApiError ? e.message : `โหลดตัวละครไม่สำเร็จ: ${e instanceof Error ? e.message : ""}`));
    return () => { alive = false; loaded?.dispose(); };
  }, [jobId]);

  const plan = plans[selected];

  // The raw 3D view, redrawn as settings change, for lining up the camera and sword.
  useEffect(() => {
    if (!rig || !plan || !raw.current) return;
    rig.setView(elevation);
    rig.setSword(sword);
    const g = raw.current.getContext("2d")!;
    raw.current.width = 256;
    raw.current.height = Math.round(256 * 1.3);
    g.drawImage(rig.frame(plan.id, 1, 0.4, plan), 0, 0, raw.current.width, raw.current.height);
  }, [rig, plan, elevation, sword]);

  const palette = (): RGB[] | null => (colors > 0 && srcPalette ? medianCut(srcPalette, colors) : null);
  const options = () => ({ standHeight, palette: palette(), outline, alphaCut: 110 });
  const progress = (label: string) => (d: number, t: number) => setBusy(`${label} ${Math.round((d / t) * 100)}%`);

  const runPreview = async () => {
    if (!rig || !plan) return;
    setError(null);
    try {
      rig.setView(elevation);
      rig.setSword(sword);
      // The first ticked clip sets the standing height, as in the export.
      const first = plans.find((p) => p.on) ?? plan;
      const list = first.id === plan.id ? [plan] : [first, plan];
      const sheets = await buildSheets(rig, list, options(), progress("กำลังเรนเดอร์"));
      setPreview({ sheets: { ...sheets, cells: [sheets.cells[list.length - 1]!] }, fps: plan.fps });
    } catch (e) {
      setError(e instanceof Error ? e.message : "เรนเดอร์ไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  };

  const runExport = async () => {
    if (!rig || !manifest) return;
    const chosen = plans.filter((p) => p.on);
    if (chosen.length === 0) return setError("เลือกอย่างน้อยหนึ่งท่า");
    const names = new Set<string>();
    for (const p of chosen) {
      if (names.has(p.name)) return setError(`ชื่อไฟล์ ${p.name} ซ้ำกัน`);
      names.add(p.name);
    }
    setError(null);
    try {
      rig.setView(elevation);
      rig.setSword(sword);
      const sheets = await buildSheets(rig, chosen, options(), progress("กำลังทำสไปรต์ชีต"));
      setBusy("กำลังรวมไฟล์…");
      const files = [];
      for (let i = 0; i < chosen.length; i++) files.push({ name: `${chosen[i]!.name}.png`, data: await sheetPng(sheets.cells[i]!, sheets.cell) });
      files.push({ name: "sprites.json", data: new TextEncoder().encode(JSON.stringify(spritesJson(manifest.name, chosen, sheets), null, 2)) });
      const url = URL.createObjectURL(zip(files));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug(manifest.name) === "clip" ? "character" : slug(manifest.name)}_sprites.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ส่งออกไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  };

  const update = (i: number, patch: Partial<ClipPlan & { on: boolean }>) => setPlans((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const setSwordVec = (k: "rot" | "pos", axis: number, v: number) => setSword((s) => {
    const next = [...s[k]] as [number, number, number];
    next[axis] = v;
    return { ...s, [k]: next };
  });

  if (error && !manifest) return <><PageTitle title="สตูดิโอสไปรต์" /><Notice tone="bad">{error}</Notice></>;
  if (!manifest) return <><PageTitle title="สตูดิโอสไปรต์" /><Loading /></>;

  return (
    <>
      <PageTitle title={`สตูดิโอ: ${manifest.name}`} sub="เรนเดอร์ 8 ทิศในเครื่องนี้ ไม่ใช้เครดิต" />
      <p><a href="#/sprites">← กลับไปหน้าสไปรต์</a></p>
      {manifest.failed.length > 0 && <Notice tone="warn">ท่าที่ทำไม่สำเร็จ (คืนเครดิตแล้ว): {manifest.failed.map((f) => f.name).join(", ")}</Notice>}
      {!rig && !error && <Notice>กำลังโหลดโมเดล 3 มิติ…</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}

      <section className="card">
        <h2>ตัวอย่าง</h2>
        <div className="studio-view">
          <figure>
            <canvas ref={raw} className="raw-view" aria-label="ภาพ 3 มิติก่อนทำพิกเซล" />
            <figcaption className="hint">3 มิติ (ทิศ {DIRS[1]})</figcaption>
          </figure>
          {preview && (
            <figure>
              <Compass sheets={preview.sheets} index={0} fps={preview.fps} />
              <figcaption className="hint">{preview.sheets.cell.w}×{preview.sheets.cell.h} พิกเซลต่อช่อง</figcaption>
            </figure>
          )}
        </div>
        <label className="field">
          <span>ท่าที่ดู</span>
          <select value={selected} onChange={(e) => setSelected(Number(e.target.value))}>
            {plans.map((p, i) => <option key={p.id} value={i}>{p.name}</option>)}
          </select>
        </label>
        <div className="actions">
          <button className="btn" disabled={!rig || !!busy} onClick={runPreview}>{busy ?? "ดูตัวอย่างพิกเซล 8 ทิศ"}</button>
        </div>
      </section>

      <section className="card">
        <h2>รูปแบบ</h2>
        <div className="field-row">
          <label className="field"><span>มุมกล้อง (องศา)</span><input type="number" min={15} max={70} value={elevation} onChange={(e) => setElevation(num(e.target.value, 15, 70, 35))} /></label>
          <label className="field"><span>ความสูงตัวละคร (px)</span><input type="number" min={24} max={300} value={standHeight} onChange={(e) => setStandHeight(num(e.target.value, 24, 300, 100))} /></label>
          <label className="field"><span>จำนวนสี (0 = ไม่จำกัด)</span><input type="number" min={0} max={128} value={colors} onChange={(e) => setColors(num(e.target.value, 0, 128, 40))} /></label>
          <label className="check"><input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} />เส้นขอบเข้ม 1px</label>
        </div>
        <p className="hint">สีมาจากรูปต้นฉบับที่อัปโหลด ทำให้สไปรต์ใช้โทนเดียวกับภาพวาด</p>
        {rig?.hasHand && (
          <details>
            <summary>อาวุธ (Meshy มักไม่ปั้นอาวุธมาด้วย)</summary>
            <label className="check"><input type="checkbox" checked={sword.on} onChange={(e) => setSword({ ...sword, on: e.target.checked })} />ใส่ดาบในมือขวา</label>
            <label className="field"><span>ความยาวดาบ (เมตร)</span><input type="number" step={0.05} min={0.3} max={2} value={sword.length} onChange={(e) => setSword({ ...sword, length: num(e.target.value, 0.3, 2, 0.95) })} /></label>
            <div className="field-row three">
              {(["X", "Y", "Z"] as const).map((ax, i) => (
                <label key={ax} className="field"><span>หมุน {ax}°</span><input type="number" step={5} value={sword.rot[i]} onChange={(e) => setSwordVec("rot", i, num(e.target.value, -360, 360, 0))} /></label>
              ))}
              {(["X", "Y", "Z"] as const).map((ax, i) => (
                <label key={ax} className="field"><span>เลื่อน {ax} (ม.)</span><input type="number" step={0.01} value={sword.pos[i]} onChange={(e) => setSwordVec("pos", i, num(e.target.value, -1, 1, 0))} /></label>
              ))}
            </div>
          </details>
        )}
      </section>

      <section className="card">
        <h2>ท่าที่จะส่งออก</h2>
        <p className="hint">ท่าแรกที่เลือกใช้วัดความสูงตอนยืน ควรเป็นท่ายืน (idle)</p>
        {plans.map((p, i) => (
          <details key={p.id} className="clip">
            <summary>
              <label className="check" onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={p.on} onChange={(e) => update(i, { on: e.target.checked })} />
                {p.name}
              </label>
              <span className="hint">{p.frames} เฟรม{p.loop ? " · วน" : ""}</span>
            </summary>
            <div className="field-row">
              <label className="field"><span>ชื่อไฟล์</span><input value={p.name} onChange={(e) => update(i, { name: slug(e.target.value) })} /></label>
              <label className="field"><span>จำนวนเฟรม</span><input type="number" min={1} max={32} value={p.frames} onChange={(e) => update(i, { frames: num(e.target.value, 1, 32, 8) })} /></label>
              <label className="field"><span>เริ่ม (%)</span><input type="number" min={0} max={99} value={Math.round(p.from * 100)} onChange={(e) => update(i, { from: num(e.target.value, 0, 99, 0) / 100 })} /></label>
              <label className="field"><span>จบ (%)</span><input type="number" min={1} max={100} value={Math.round(p.to * 100)} onChange={(e) => update(i, { to: num(e.target.value, 1, 100, 100) / 100 })} /></label>
              <label className="field"><span>เฟรมต่อวินาที</span><input type="number" min={1} max={60} value={p.fps} onChange={(e) => update(i, { fps: num(e.target.value, 1, 60, 12) })} /></label>
              <label className="check"><input type="checkbox" checked={p.loop} onChange={(e) => update(i, { loop: e.target.checked })} />วนซ้ำ</label>
              <label className="check"><input type="checkbox" checked={p.lock} onChange={(e) => update(i, { lock: e.target.checked })} />ตรึงอยู่กับที่ (ท่ากระโดด)</label>
            </div>
          </details>
        ))}
        <div className="actions">
          <button className="btn btn-primary" disabled={!rig || !!busy} onClick={runExport}>{busy ?? "ส่งออกสไปรต์ชีต (.zip)"}</button>
        </div>
        <p className="hint">ได้ PNG หนึ่งไฟล์ต่อท่า แถวละหนึ่งทิศ (S, SW, W, NW, N, NE, E, SE) พร้อม sprites.json บอกขนาดช่องและจุดเท้า</p>
      </section>
    </>
  );
}
