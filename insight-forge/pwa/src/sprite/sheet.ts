import { alphaBox, pixelize, union, type Box, type RGB } from "./pixel";
import { DIRS, RAW_H, RAW_W, type SpriteRig } from "./render";

/** One animation in the export: which clip, how many frames, which part of it. */
export interface ClipPlan {
  id: string;
  /** File name in the export, e.g. "slash". */
  name: string;
  frames: number;
  loop: boolean;
  from: number;
  to: number;
  lock: boolean;
  fps: number;
}

export interface SheetOptions {
  /** Height in pixels of the standing pose (first clip, facing south, first frame). */
  standHeight: number;
  palette: RGB[] | null;
  outline: boolean;
  alphaCut: number;
}

export interface Sheets {
  cell: { w: number; h: number };
  anchor: { x: number; y: number };
  /** [plan][direction][frame] */
  cells: ImageData[][][];
}

const fractionOf = (p: ClipPlan, f: number) => (p.loop ? f / p.frames : p.frames === 1 ? 0 : f / (p.frames - 1));
const idle = () => new Promise((r) => setTimeout(r, 0));

/**
 * Renders every plan in 8 directions and pixelizes it. Two passes: the first
 * finds one crop box that fits every frame (so the feet stay put from cell to
 * cell), the second renders again and finishes each cell. Keeping full-size
 * frames between passes would need hundreds of MB.
 */
export async function buildSheets(rig: SpriteRig, plans: ClipPlan[], opt: SheetOptions, onProgress: (done: number, total: number) => void): Promise<Sheets> {
  const total = plans.reduce((s, p) => s + p.frames * 8, 0) * 2;
  let done = 0;
  const scratch = new OffscreenCanvas(RAW_W, RAW_H);
  const g = scratch.getContext("2d", { willReadFrequently: true })!;
  const read = (c: HTMLCanvasElement) => {
    g.clearRect(0, 0, RAW_W, RAW_H);
    g.drawImage(c, 0, 0);
    return g.getImageData(0, 0, RAW_W, RAW_H);
  };

  let box: Box | null = null;
  let stand: Box | null = null;
  for (const p of plans) {
    for (let d = 0; d < 8; d++) {
      for (let f = 0; f < p.frames; f++) {
        const b = alphaBox(read(rig.frame(p.id, d, fractionOf(p, f), p)));
        box = union(box, b);
        if (!stand && d === 0 && f === 0) stand = b;
        if (++done % 8 === 0) { onProgress(done, total); await idle(); }
      }
    }
  }
  if (!box || !stand) throw new Error("ไม่เห็นตัวละครในภาพ ลองปรับมุมกล้อง");
  const pad = 4;
  box = { x0: Math.max(0, box.x0 - pad), y0: Math.max(0, box.y0 - pad), x1: Math.min(RAW_W, box.x1 + pad), y1: Math.min(RAW_H, box.y1 + pad) };
  const scale = opt.standHeight / (stand.y1 - stand.y0);
  const w = Math.max(1, Math.round((box.x1 - box.x0) * scale));
  const h = Math.max(1, Math.round((box.y1 - box.y0) * scale));

  const cache = new Map<number, RGB>();
  const cells: ImageData[][][] = [];
  for (const p of plans) {
    const rows: ImageData[][] = [];
    for (let d = 0; d < 8; d++) {
      const row: ImageData[] = [];
      for (let f = 0; f < p.frames; f++) {
        row.push(pixelize(rig.frame(p.id, d, fractionOf(p, f), p), box, w, h, opt, cache));
        if (++done % 8 === 0) { onProgress(done, total); await idle(); }
      }
      rows.push(row);
    }
    cells.push(rows);
  }
  onProgress(total, total);
  return {
    cell: { w, h },
    anchor: { x: Math.round(((stand.x0 + stand.x1) / 2 - box.x0) * scale), y: Math.round((stand.y1 - box.y0) * scale) },
    cells,
  };
}

/** One sheet per plan: a row per direction (in DIRS order), a column per frame. */
export async function sheetPng(cells: ImageData[][], cell: { w: number; h: number }): Promise<Uint8Array> {
  const frames = cells[0]?.length ?? 0;
  const c = new OffscreenCanvas(cell.w * frames, cell.h * 8);
  const g = c.getContext("2d")!;
  cells.forEach((row, d) => row.forEach((img, f) => g.putImageData(img, f * cell.w, d * cell.h)));
  return new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
}

export function spritesJson(name: string, plans: ClipPlan[], s: Sheets) {
  return {
    name,
    cell: s.cell,
    anchor: s.anchor,
    directions: DIRS,
    animations: Object.fromEntries(plans.map((p) => [p.name, { file: `${p.name}.png`, frames: p.frames, loop: p.loop, fps: p.fps, rows: "one per direction, in 'directions' order" }])),
  };
}
