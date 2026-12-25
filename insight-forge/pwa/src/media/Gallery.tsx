import { lazy, Suspense, useState } from "react";
import { fileUrl } from "../api";
import type { JobOutputs, MediaFile } from "../types";
import { zip } from "../sprite/zip";

// three.js only loads when a model is opened.
const ModelViewer = lazy(() => import("./ModelViewer").then((m) => ({ default: m.ModelViewer })));

type Item = JobOutputs["items"][number];

const fileName = (key: string) => key.slice(key.lastIndexOf("/") + 1);

export const sizeText = (bytes: number) =>
  bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;

function Download({ file, children }: { file: MediaFile; children: React.ReactNode }) {
  return (
    <a className="btn btn-small" href={fileUrl(file.key)} download={fileName(file.key)}>
      {children} <span className="hint">({sizeText(file.bytes)})</span>
    </a>
  );
}

function Pictures({ files, id }: { files: MediaFile[]; id: string }) {
  return (
    <div className="media-grid">
      {files.map((f, i) => (
        <figure key={f.key} className="media-pic">
          <a href={fileUrl(f.key)} target="_blank" rel="noreferrer" aria-label={`เปิดภาพ ${id} ${i + 1} ขนาดเต็ม`}>
            <img src={fileUrl(f.key)} alt={`${id} ${files.length > 1 ? i + 1 : ""}`.trim()} loading="lazy" width={f.width} height={f.height} />
          </a>
          <figcaption>
            {f.width && f.height ? <span className="hint">{f.width}×{f.height}</span> : null}
            <Download file={f}>ดาวน์โหลด</Download>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

function Voice({ file }: { file: MediaFile }) {
  return (
    <div className="media-audio">
      <audio controls preload="none" src={fileUrl(file.key)} />
      <Download file={file}>ดาวน์โหลด</Download>
    </div>
  );
}

function Model({ model, thumb, id }: { model: MediaFile; thumb?: MediaFile; id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="media-model">
      {open ? (
        <Suspense fallback={<p className="hint">กำลังโหลดตัวแสดง 3 มิติ…</p>}>
          <ModelViewer url={fileUrl(model.key)} label={id} />
        </Suspense>
      ) : thumb ? (
        <button className="media-thumb" onClick={() => setOpen(true)} aria-label={`ดู ${id} แบบ 3 มิติ`}>
          <img src={fileUrl(thumb.key)} alt={`ภาพตัวอย่าง ${id}`} loading="lazy" width={thumb.width} height={thumb.height} />
        </button>
      ) : null}
      <div className="actions">
        <button className="btn btn-small" onClick={() => setOpen((v) => !v)}>{open ? "ปิดแบบ 3 มิติ" : "ดูแบบ 3 มิติ"}</button>
        <Download file={model}>ดาวน์โหลด GLB</Download>
      </div>
    </div>
  );
}

/** The files of one output item: pictures, a voice line, or a 3D model and its thumbnail. */
export function MediaItem({ item }: { item: Item }) {
  const files = item.files ?? [];
  if (files.length === 0) return null;
  const pics = files.filter((f) => f.kind === "image");
  const audio = files.filter((f) => f.kind === "audio");
  const models = files.filter((f) => f.kind === "model");
  const thumbs = files.filter((f) => f.kind === "thumbnail");
  return (
    <>
      {pics.length > 0 && <Pictures files={pics} id={item.id} />}
      {audio.map((f) => <Voice key={f.key} file={f} />)}
      {models.map((f, i) => <Model key={f.key} model={f} thumb={thumbs[i] ?? thumbs[0]} id={item.id} />)}
    </>
  );
}

/** Every media file of a job in one zip, fetched with the owner's session. */
export function DownloadAll({ jobId, outputs }: { jobId: string; outputs: JobOutputs }) {
  const files = outputs.items.flatMap((it) => it.files ?? []);
  const [state, setState] = useState<{ busy: boolean; done: number; error?: string }>({ busy: false, done: 0 });
  if (files.length < 2) return null;
  const total = files.reduce((n, f) => n + f.bytes, 0);

  const run = async () => {
    setState({ busy: true, done: 0 });
    try {
      const entries: { name: string; data: Uint8Array }[] = [];
      for (const f of files) {
        const res = await fetch(fileUrl(f.key), { credentials: "include" });
        if (!res.ok) throw new Error(String(res.status));
        entries.push({ name: f.key.slice(`results/${jobId}/`.length), data: new Uint8Array(await res.arrayBuffer()) });
        setState({ busy: true, done: entries.length });
      }
      const url = URL.createObjectURL(zip(entries));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${jobId}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setState({ busy: false, done: 0 });
    } catch {
      setState({ busy: false, done: 0, error: "ดาวน์โหลดไม่ครบ ลองใหม่อีกครั้ง" });
    }
  };

  return (
    <div className="actions">
      <button className="btn" disabled={state.busy} onClick={run}>
        {state.busy ? `กำลังรวมไฟล์ ${state.done}/${files.length}…` : `ดาวน์โหลดทั้งหมด ${files.length} ไฟล์ (${sizeText(total)}) เป็น zip`}
      </button>
      {state.error && <span className="field-error">{state.error}</span>}
    </div>
  );
}
