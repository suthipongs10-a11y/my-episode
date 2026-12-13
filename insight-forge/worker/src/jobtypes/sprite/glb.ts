/**
 * Shrinks an animation GLB to its skeleton and motion: nodes (with names and
 * rest transforms) and animations, without meshes, skins, materials or
 * textures. A Meshy animation file carries the whole character (~13 MB); the
 * motion alone is a few hundred KB, and every Meshy rig shares the skeleton,
 * so the clip plays on any character.
 */

const MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

interface Gltf {
  asset: unknown;
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: Record<string, unknown>[];
  animations?: { name?: string; channels: { sampler: number; target: { node?: number; path: string } }[]; samplers: { input: number; output: number; interpolation?: string }[] }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; min?: number[]; max?: number[]; normalized?: boolean }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
}

export function parseGlb(glb: ArrayBuffer): { json: Gltf; bin: Uint8Array } {
  const view = new DataView(glb);
  if (glb.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw new Error("not a GLB file");
  let offset = 12;
  let json: Gltf | null = null;
  let bin = new Uint8Array(0);
  while (offset + 8 <= glb.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const body = new Uint8Array(glb, offset + 8, length);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(body)) as Gltf;
    else if (type === BIN_CHUNK) bin = body;
    offset += 8 + length;
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { json, bin };
}

const pad4 = (n: number) => (n + 3) & ~3;

export function buildGlb(json: unknown, bin: Uint8Array): ArrayBuffer {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(jsonBytes.length);
  const binLen = pad4(bin.length);
  const total = 12 + 8 + jsonLen + (binLen > 0 ? 8 + binLen : 0);
  const out = new ArrayBuffer(total);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, JSON_CHUNK, true);
  bytes.set(jsonBytes, 20);
  bytes.fill(0x20, 20 + jsonBytes.length, 20 + jsonLen); // JSON is padded with spaces
  if (binLen > 0) {
    const at = 20 + jsonLen;
    view.setUint32(at, binLen, true);
    view.setUint32(at + 4, BIN_CHUNK, true);
    bytes.set(bin, at + 8);
  }
  return out;
}

export function stripToAnimation(glb: ArrayBuffer): ArrayBuffer {
  const { json, bin } = parseGlb(glb);
  const accessors = json.accessors ?? [];
  const views = json.bufferViews ?? [];
  const used = [...new Set((json.animations ?? []).flatMap((a) => a.samplers.flatMap((s) => [s.input, s.output])))].sort((a, b) => a - b);

  // Copy each used accessor's bytes into a fresh, tightly packed buffer.
  const remap = new Map<number, number>();
  const newAccessors: NonNullable<Gltf["accessors"]> = [];
  const newViews: NonNullable<Gltf["bufferViews"]> = [];
  const parts: Uint8Array[] = [];
  let length = 0;
  for (const index of used) {
    const acc = accessors[index];
    if (!acc || acc.bufferView === undefined) throw new Error("animation accessor without data");
    const bv = views[acc.bufferView]!;
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type] ?? 1;
    const size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType] ?? 4;
    const elem = comps * size;
    const stride = bv.byteStride && bv.byteStride > elem ? bv.byteStride : elem;
    const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const chunk = new Uint8Array(acc.count * elem);
    for (let i = 0; i < acc.count; i++) chunk.set(bin.subarray(start + i * stride, start + i * stride + elem), i * elem);
    const aligned = pad4(length);
    if (aligned > length) parts.push(new Uint8Array(aligned - length));
    parts.push(chunk);
    newViews.push({ buffer: 0, byteOffset: aligned, byteLength: chunk.length });
    remap.set(index, newAccessors.length);
    const { bufferView: _bv, byteOffset: _bo, ...rest } = acc;
    newAccessors.push({ ...rest, bufferView: newViews.length - 1, byteOffset: 0 });
    length = aligned + chunk.length;
  }
  const newBin = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    newBin.set(p, at);
    at += p.length;
  }

  const nodes = (json.nodes ?? []).map((n) => {
    const { mesh: _m, skin: _s, camera: _c, ...rest } = n;
    return rest;
  });
  const out = {
    asset: json.asset,
    scene: json.scene ?? 0,
    scenes: json.scenes,
    nodes,
    animations: (json.animations ?? []).map((a) => ({
      ...a,
      samplers: a.samplers.map((s) => ({ ...s, input: remap.get(s.input)!, output: remap.get(s.output)! })),
    })),
    accessors: newAccessors,
    bufferViews: newViews,
    buffers: [{ byteLength: newBin.length }],
  };
  return buildGlb(out, newBin);
}
