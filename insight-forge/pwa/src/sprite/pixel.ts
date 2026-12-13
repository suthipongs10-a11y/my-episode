/**
 * Pixel-art finishing for 3D renders, matching the prototype's pipeline:
 * one crop box for every frame, a downscale, a hard alpha edge, colours
 * snapped to a palette taken from the source art, and a 1px dark outline.
 */

export type RGB = [number, number, number];
export interface Box { x0: number; y0: number; x1: number; y1: number }

export const OUTLINE: RGB = [22, 19, 24];

/** The bounding box of pixels with alpha above `min`, or null. */
export function alphaBox(img: ImageData, min = 24): Box | null {
  const { width: w, height: h, data } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3]! > min) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

export function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/** A median-cut palette from the opaque pixels of an image. */
export function medianCut(img: ImageData, colors: number): RGB[] {
  const px: RGB[] = [];
  const step = Math.max(1, Math.floor((img.width * img.height) / 120_000));
  for (let i = 0; i < img.width * img.height; i += step) {
    if (img.data[i * 4 + 3]! > 200) px.push([img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!]);
  }
  if (px.length === 0) return [[128, 128, 128]];
  let boxes: RGB[][] = [px];
  while (boxes.length < colors) {
    let best = -1, bestRange = -1, bestCh = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255, hi = 0;
        for (const p of b) { if (p[ch]! < lo) lo = p[ch]!; if (p[ch]! > hi) hi = p[ch]!; }
        if (hi - lo > bestRange) { bestRange = hi - lo; best = i; bestCh = ch; }
      }
    });
    if (best < 0 || bestRange <= 0) break;
    const b = boxes[best]!.sort((p, q) => p[bestCh]! - q[bestCh]!);
    const mid = b.length >> 1;
    boxes = [...boxes.slice(0, best), b.slice(0, mid), b.slice(mid), ...boxes.slice(best + 1)];
  }
  return boxes.map((b) => {
    let r = 0, g = 0, bl = 0;
    for (const p of b) { r += p[0]; g += p[1]; bl += p[2]; }
    return [Math.round(r / b.length), Math.round(g / b.length), Math.round(bl / b.length)] as RGB;
  });
}

function nearest(pal: RGB[], r: number, g: number, b: number, cache: Map<number, RGB>): RGB {
  const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
  const hit = cache.get(key);
  if (hit) return hit;
  let best = pal[0]!, bd = Infinity;
  for (const p of pal) {
    // Weighted distance: the eye is most sensitive to green.
    const d = 2 * (p[0] - r) ** 2 + 4 * (p[1] - g) ** 2 + 3 * (p[2] - b) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  cache.set(key, best);
  return best;
}

export interface PixelOptions {
  palette: RGB[] | null;
  outline: boolean;
  alphaCut: number;
}

/**
 * Crops `src` to `box`, scales it to w x h, and returns the finished cell.
 * The browser's smoothing resamples with premultiplied alpha, so edges do not
 * pick up the transparent black.
 */
export function pixelize(src: CanvasImageSource, box: Box, w: number, h: number, opt: PixelOptions, cache: Map<number, RGB>): ImageData {
  // Halve in steps first: a single large drawImage downscale aliases.
  let cur: CanvasImageSource = src;
  let cw = box.x1 - box.x0, ch = box.y1 - box.y0, sx = box.x0, sy = box.y0;
  while (cw / 2 >= w * 1.5) {
    const c = new OffscreenCanvas(Math.ceil(cw / 2), Math.ceil(ch / 2));
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(cur, sx, sy, cw, ch, 0, 0, c.width, c.height);
    cur = c; cw = c.width; ch = c.height; sx = 0; sy = 0;
  }
  const out = new OffscreenCanvas(w, h);
  const g = out.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(cur, sx, sy, cw, ch, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (d[i * 4 + 3]! > opt.alphaCut) {
      solid[i] = 1;
      // getImageData returns straight (un-premultiplied) colour.
      let r = d[i * 4]!, gg = d[i * 4 + 1]!, b = d[i * 4 + 2]!;
      if (opt.palette) [r, gg, b] = nearest(opt.palette, r, gg, b, cache);
      d[i * 4] = r; d[i * 4 + 1] = gg; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
    } else {
      d[i * 4 + 3] = 0;
    }
  }
  if (opt.outline) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (solid[i]) continue;
        const n = (x > 0 && solid[i - 1]) || (x < w - 1 && solid[i + 1]) || (y > 0 && solid[i - w]) || (y < h - 1 && solid[i + w])
          || (x > 0 && y > 0 && solid[i - w - 1]) || (x < w - 1 && y > 0 && solid[i - w + 1]) || (x > 0 && y < h - 1 && solid[i + w - 1]) || (x < w - 1 && y < h - 1 && solid[i + w + 1]);
        if (n) { d[i * 4] = OUTLINE[0]; d[i * 4 + 1] = OUTLINE[1]; d[i * 4 + 2] = OUTLINE[2]; d[i * 4 + 3] = 255; }
      }
    }
  }
  return img;
}
