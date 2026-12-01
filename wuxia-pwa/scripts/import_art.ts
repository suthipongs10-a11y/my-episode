// Imports the art packs ChatGPT makes (zip files in art_inbox/) into
// public/assets/, rebuilds src/data/art-manifest.json from what is really in
// public/assets/, and prints a Thai report the game's owner can act on.
//
//   npm run import-art
//   tsx scripts/import_art.ts --inbox <dir> --assets <dir> --registry <file> \
//       --data <dir> --docs <dir>        (every option is optional; tests use them)
//
// The zips are made by a language model, so nothing in them is trusted: sizes
// are measured from the bytes, the paths are filtered, and an odd file is
// skipped with a warning instead of crashing the run. The script never
// converts, resizes or recompresses an image, and never touches the zips.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unzipSync } from "fflate";
import { imageSize } from "image-size";

export const FOLDERS = ["bg", "char", "monster", "pet", "cg", "icon", "ui"] as const;
export type Folder = (typeof FOLDERS)[number];

interface Spec {
  sizes: [number, number][];
  maxBytes: number;
}

// The table in the P0-02 work order. 1 KB = 1024 bytes.
export const SPECS: Record<Folder, Spec> = {
  bg: { sizes: [[1536, 1024]], maxBytes: 400 * 1024 },
  char: { sizes: [[1024, 1536]], maxBytes: 300 * 1024 },
  monster: { sizes: [[1024, 1024]], maxBytes: 300 * 1024 },
  pet: { sizes: [[1024, 1024]], maxBytes: 250 * 1024 },
  cg: { sizes: [[1536, 1024]], maxBytes: 400 * 1024 },
  icon: { sizes: [[256, 256]], maxBytes: 40 * 1024 },
  ui: {
    sizes: [
      [1024, 1024],
      [1536, 1024],
    ],
    maxBytes: 350 * 1024,
  },
};

// A zip entry bigger than this is never unpacked (guards against a zip bomb).
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

const NAME_RE = /^[a-z0-9_]+\.webp$/;
const REF_RE = new RegExp(`^(?:${FOLDERS.join("|")})/[a-z0-9_]+\\.webp$`);

export interface ImportOptions {
  inboxDir: string;
  assetsDir: string;
  registryPath: string;
  dataDir: string;
  docsDir: string;
}

export interface ImportResult {
  exitCode: 0 | 1;
  report: string;
  registry: Registry;
}

export interface RegistryEntry {
  width: number;
  height: number;
  bytes: number;
}

export interface Registry {
  version: 1;
  files: Record<string, RegistryEntry>;
}

export function defaultOptions(): ImportOptions {
  const root = fileURLToPath(new URL("..", import.meta.url));
  return {
    inboxDir: join(root, "art_inbox"),
    assetsDir: join(root, "public", "assets"),
    registryPath: join(root, "src", "data", "art-manifest.json"),
    dataDir: join(root, "src", "data"),
    docsDir: join(root, "art"),
  };
}

// ---------------------------------------------------------------------------
// Classifying a path found inside a zip

export type Classified =
  | { kind: "dir" }
  | { kind: "junk" }
  | { kind: "manifest" }
  | { kind: "sheet" }
  | { kind: "accept"; folder: Folder; file: string }
  | { kind: "skip"; reason: string };

export function classifyEntry(rawPath: string): Classified {
  const path = rawPath.replace(/\\/g, "/");
  if (path.endsWith("/")) return { kind: "dir" };
  const segs = path.split("/").filter((s) => s !== "" && s !== ".");
  const last = segs[segs.length - 1];
  if (last === undefined) return { kind: "dir" };
  if (segs.includes("__MACOSX") || last === ".DS_Store" || last.startsWith("._")) {
    return { kind: "junk" };
  }
  if (last.toLowerCase() === "manifest.csv") return { kind: "manifest" };

  // Drop wrapper folders until the first of the seven known names.
  const idx = segs.findIndex((s) => (FOLDERS as readonly string[]).includes(s));
  if (idx < 0) return { kind: "skip", reason: "อยู่นอก 7 โฟลเดอร์ที่กำหนด" };
  const rest = segs.slice(idx);
  if (rest[0] === "icon" && rest[1] === "_sheets") return { kind: "sheet" };
  if (rest.length !== 2) {
    return { kind: "skip", reason: "พาธไม่อยู่ในรูป <โฟลเดอร์>/<ชื่อ>.webp" };
  }
  const folder = rest[0] as Folder;
  const file = rest[1] as string;
  if (!file.toLowerCase().endsWith(".webp")) {
    return { kind: "skip", reason: "ไม่ใช่ไฟล์ WebP" };
  }
  if (!NAME_RE.test(file)) {
    return { kind: "skip", reason: "ชื่อไฟล์มีอักขระนอกเหนือที่กำหนด (ใช้ได้เฉพาะ a-z 0-9 _)" };
  }
  return { kind: "accept", folder, file };
}

// ---------------------------------------------------------------------------
// Reading things

interface Measured {
  width: number;
  height: number;
  bytes: number;
}

type MeasureResult = { ok: true; value: Measured } | { ok: false; reason: string };

function measure(data: Uint8Array): MeasureResult {
  try {
    const info = imageSize(data);
    if (info.type !== "webp") return { ok: false, reason: "ไม่ใช่ไฟล์ WebP" };
    if (!info.width || !info.height) {
      return { ok: false, reason: "อ่านกว้างสูงของภาพไม่ได้" };
    }
    return { ok: true, value: { width: info.width, height: info.height, bytes: data.length } };
  } catch {
    return { ok: false, reason: "ไม่ใช่ไฟล์ WebP หรืออ่านกว้างสูงของภาพไม่ได้" };
  }
}

/** Every `name.webp` in backticks in art/ART_PACK_*.md, minus the sheet_ ones. */
export function readExpectedNames(docsDir: string): Set<string> | null {
  const names = new Set<string>();
  try {
    for (const entry of readdirSync(docsDir)) {
      if (!/^ART_PACK_.*\.md$/.test(entry)) continue;
      const text = readFileSync(join(docsDir, entry), "utf8");
      for (const m of text.matchAll(/`([a-z0-9_]+\.webp)`/g)) {
        const name = m[1] as string;
        if (!name.startsWith("sheet_")) names.add(name);
      }
    }
  } catch {
    return null;
  }
  return names.size > 0 ? names : null;
}

/** Parse manifest.csv into rows keyed by whatever the `file` column said. */
export function parseManifestCsv(
  text: string,
): { file: string; width?: number; height?: number; bytes?: number }[] {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "");
  const cell = (s: string | undefined) => (s ?? "").trim().replace(/^"|"$/g, "").trim();
  const header = (lines[0] ?? "").split(",").map((s) => cell(s).toLowerCase());
  const col = (name: string, fallback: number) => {
    const i = header.indexOf(name);
    return i >= 0 ? i : fallback;
  };
  const iFile = col("file", 0);
  const iW = col("width", 1);
  const iH = col("height", 2);
  const iB = col("bytes", 3);
  const hasHeader = header.includes("file");
  const num = (s: string | undefined) => {
    const t = cell(s);
    if (!/^\d+$/.test(t)) return undefined;
    return Number(t);
  };
  return lines.slice(hasHeader ? 1 : 0).map((line) => {
    const parts = line.split(",");
    return {
      file: cell(parts[iFile]),
      width: num(parts[iW]),
      height: num(parts[iH]),
      bytes: num(parts[iB]),
    };
  });
}

// ---------------------------------------------------------------------------
// Formatting

function kb(bytes: number): string {
  return `${Math.ceil(bytes / 1024)} KB`;
}

function listSpec(spec: Spec): string {
  return spec.sizes.map(([w, h]) => `${w}×${h}`).join(" หรือ ");
}

// ---------------------------------------------------------------------------
// One zip

interface ZipOutcome {
  name: string;
  imported: number;
  added: number;
  replaced: number;
  identical: number;
  ignored: number;
  warnings: string[];
  skipped: string[];
  fatal: string | null;
}

function importZip(
  zipPath: string,
  assetsDir: string,
  expected: Set<string> | null,
): ZipOutcome {
  const out: ZipOutcome = {
    name: basename(zipPath),
    imported: 0,
    added: 0,
    replaced: 0,
    identical: 0,
    ignored: 0,
    warnings: [],
    skipped: [],
    fatal: null,
  };

  const wanted = new Map<string, Classified>();
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(readFileSync(zipPath)), {
      filter(file) {
        const c = classifyEntry(file.name);
        if (c.kind === "accept" || c.kind === "manifest") {
          if (file.originalSize > MAX_ENTRY_BYTES) {
            wanted.set(file.name, { kind: "skip", reason: "ไฟล์ใหญ่ผิดปกติ ไม่เปิด" });
            return false;
          }
          wanted.set(file.name, c);
          return true;
        }
        wanted.set(file.name, c);
        return false;
      },
    });
  } catch (err) {
    out.fatal = `เปิด zip ไม่ได้ (${err instanceof Error ? err.message : String(err)})`;
    return out;
  }

  // Deterministic order, whatever order the zip stored its entries in.
  const names = [...wanted.keys()].sort();

  // The shallowest manifest.csv is the zip's own.
  const manifestName = names
    .filter((n) => wanted.get(n)?.kind === "manifest")
    .sort((a, b) => a.split("/").length - b.split("/").length)[0];

  const destRoot = resolve(assetsDir);
  const seen = new Set<string>();
  const measured = new Map<string, Measured>();
  const inZip = new Set<string>();

  for (const entry of names) {
    const c = wanted.get(entry) as Classified;
    if (c.kind === "junk" || c.kind === "dir" || c.kind === "manifest") continue;
    if (c.kind === "sheet") {
      out.ignored++;
      continue;
    }
    if (c.kind === "skip") {
      out.skipped.push(`${entry}  ${c.reason}`);
      continue;
    }

    const key = `${c.folder}/${c.file}`;
    const data = files[entry];
    if (!data) continue;
    const m = measure(data);
    if (!m.ok) {
      out.skipped.push(`${key}  ${m.reason}`);
      continue;
    }

    const target = resolve(destRoot, c.folder, c.file);
    if (!target.startsWith(destRoot + sep)) {
      out.skipped.push(`${entry}  พาธชี้ออกนอกโฟลเดอร์ปลายทาง`);
      continue;
    }

    try {
      mkdirSync(dirname(target), { recursive: true });
      const existed = existsSync(target);
      const same = existed && Buffer.compare(readFileSync(target), data) === 0;
      if (!same) writeFileSync(target, data);
      if (seen.has(key)) {
        out.warnings.push(`${key}  ชื่อนี้ซ้ำใน zip เดียวกัน ใช้ไฟล์ที่อยู่หลังสุด`);
      } else if (existed) {
        out.replaced++;
        if (same) out.identical++;
      } else {
        out.added++;
      }
    } catch (err) {
      out.fatal = `เขียน ${key} ไม่ได้ (${err instanceof Error ? err.message : String(err)})`;
      return out;
    }
    seen.add(key);
    out.imported = seen.size;
    measured.set(key, m.value);
    inZip.add(key);

    // Spec checks. The image is kept either way: a slightly wrong picture is
    // better than a coloured box, and asking for a redo is the owner's call.
    const spec = SPECS[c.folder];
    const { width, height, bytes } = m.value;
    if (!spec.sizes.some(([w, h]) => w === width && h === height)) {
      out.warnings.push(
        `${key}  กว้างสูง ${width}×${height} ไม่ตรงสเปก ${listSpec(spec)}`,
      );
    }
    if (bytes > spec.maxBytes) {
      out.warnings.push(`${key}  ขนาดไฟล์ ${kb(bytes)} เกิน ${kb(spec.maxBytes)}`);
    }
    // A name the art docs never mention is almost always a misspelling by
    // ChatGPT, and the game would then silently never find the picture.
    if (expected && !expected.has(c.file)) {
      out.warnings.push(`${key}  ชื่อนี้ไม่อยู่ในเอกสารแพ็กภาพ ตรวจตัวสะกด`);
    }
  }

  // Compare against manifest.csv. It only ever produces warnings.
  if (manifestName !== undefined) {
    const csv = files[manifestName];
    if (csv) {
      const rows = parseManifestCsv(new TextDecoder().decode(csv));
      for (const row of rows) {
        let key: string | null = null;
        const c = classifyEntry(row.file);
        if (c.kind === "accept") key = `${c.folder}/${c.file}`;
        else if (c.kind === "sheet") continue;
        else {
          const base = row.file.replace(/\\/g, "/").split("/").pop() ?? "";
          key = [...inZip].find((k) => k.endsWith(`/${base}`)) ?? null;
        }
        const real = key ? measured.get(key) : undefined;
        if (!key || !real) continue;
        const diffs: string[] = [];
        if (row.width !== undefined && row.width !== real.width) {
          diffs.push(`กว้าง ${row.width} (วัดได้ ${real.width})`);
        }
        if (row.height !== undefined && row.height !== real.height) {
          diffs.push(`สูง ${row.height} (วัดได้ ${real.height})`);
        }
        if (row.bytes !== undefined && row.bytes !== real.bytes) {
          diffs.push(`ไบต์ ${row.bytes} (วัดได้ ${real.bytes})`);
        }
        if (diffs.length > 0) {
          out.warnings.push(`${key}  manifest.csv ไม่ตรงกับไฟล์จริง: ${diffs.join(", ")}`);
        }
      }
    }
  }

  out.warnings.sort();
  out.skipped.sort();
  return out;
}

// ---------------------------------------------------------------------------
// Registry, rebuilt from what is really on disk

export function scanAssets(assetsDir: string): { registry: Registry; problems: string[] } {
  const entries: [string, RegistryEntry][] = [];
  const problems: string[] = [];
  for (const folder of FOLDERS) {
    const dir = join(assetsDir, folder);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (!NAME_RE.test(name) || !statSync(full).isFile()) continue;
      const m = measure(readFileSync(full));
      if (!m.ok) {
        problems.push(`${folder}/${name}  ${m.reason} จึงไม่ลงทะเบียน`);
        continue;
      }
      entries.push([`${folder}/${name}`, m.value]);
    }
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const files: Record<string, RegistryEntry> = {};
  for (const [key, v] of entries) {
    files[key] = { width: v.width, height: v.height, bytes: v.bytes };
  }
  return { registry: { version: 1, files }, problems };
}

export function serializeRegistry(registry: Registry): string {
  return `${JSON.stringify(registry, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Pictures the game data points at

function collectStrings(value: unknown, into: Set<string>): void {
  if (typeof value === "string") {
    if (REF_RE.test(value)) into.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, into);
  } else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, into);
  }
}

function listJson(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJson(full));
    else if (entry.isFile() && entry.name.endsWith(".json") && entry.name !== "art-manifest.json") {
      out.push(full);
    }
  }
  return out;
}

export function findMissingReferences(
  dataDir: string,
  registry: Registry,
): { missing: string[]; problems: string[] } {
  const refs = new Set<string>();
  const problems: string[] = [];
  if (!existsSync(dataDir)) return { missing: [], problems };
  for (const file of listJson(dataDir).sort()) {
    try {
      collectStrings(JSON.parse(readFileSync(file, "utf8")), refs);
    } catch {
      problems.push(`${file}  อ่านเป็น JSON ไม่ได้ จึงตรวจภาพที่อ้างถึงไม่ได้`);
    }
  }
  const missing = [...refs].filter((r) => !Object.hasOwn(registry.files, r)).sort();
  return { missing, problems };
}

// ---------------------------------------------------------------------------
// The whole run

function section(lines: string[], title: string, items: string[]): void {
  if (items.length === 0) return;
  lines.push("", `${title} ${items.length} รายการ`);
  for (const item of items) lines.push(`  ${item}`);
}

export function runImport(options: ImportOptions): ImportResult {
  const lines: string[] = [];
  let failed = false;

  let zips: string[] = [];
  try {
    zips = existsSync(options.inboxDir)
      ? readdirSync(options.inboxDir)
          .filter((n) => n.toLowerCase().endsWith(".zip"))
          .sort()
      : [];
  } catch (err) {
    failed = true;
    lines.push(`อ่านโฟลเดอร์ ${options.inboxDir} ไม่ได้ (${err instanceof Error ? err.message : String(err)})`);
  }

  const expected = readExpectedNames(options.docsDir);

  if (zips.length === 0 && !failed) lines.push("ไม่พบไฟล์ zip ใน art_inbox/ ไม่มีอะไรให้นำเข้า");

  for (const zip of zips) {
    const o = importZip(join(options.inboxDir, zip), options.assetsDir, expected);
    if (lines.length > 0) lines.push("");
    lines.push(o.name);
    if (o.fatal) {
      failed = true;
      lines.push(`  ผิดพลาด: ${o.fatal}`);
    }
    if (o.imported > 0 || !o.fatal) {
      const same = o.identical > 0 ? ` ในนี้เหมือนเดิมทุกไบต์ ${o.identical}` : "";
      lines.push(`  นำเข้า ${o.imported} ไฟล์ (ใหม่ ${o.added} แทนที่ ${o.replaced}${same})`);
    }
    if (o.ignored > 0) lines.push(`  ไม่นำเข้า ${o.ignored} ไฟล์ (แผ่นต้นฉบับใน icon/_sheets/ ไม่ใช้ในเกม)`);
    section(lines, "คำเตือน", o.warnings);
    section(lines, "ข้าม", o.skipped);
  }

  // Rebuild the registry from disk, whatever just happened.
  const scan = scanAssets(options.assetsDir);
  const text = serializeRegistry(scan.registry);
  try {
    mkdirSync(dirname(options.registryPath), { recursive: true });
    const current = existsSync(options.registryPath) ? readFileSync(options.registryPath, "utf8") : null;
    if (current !== text) writeFileSync(options.registryPath, text);
  } catch (err) {
    failed = true;
    lines.push("", `เขียนทะเบียนภาพไม่ได้ (${err instanceof Error ? err.message : String(err)})`);
  }
  section(lines, "ไฟล์ในโฟลเดอร์ภาพที่ไม่ลงทะเบียน", scan.problems);

  const refs = findMissingReferences(options.dataDir, scan.registry);
  section(lines, "ข้อมูลที่อ่านไม่ได้", refs.problems);
  section(lines, "ภาพที่ข้อมูลเกมอ้างถึงแต่ยังไม่มีไฟล์", refs.missing);

  const have = Object.keys(scan.registry.files);
  lines.push("");
  if (expected) {
    const inList = have.filter((k) => expected.has(k.slice(k.indexOf("/") + 1))).length;
    const extra = have.length - inList;
    const tail = extra > 0 ? ` (อีก ${extra} ไฟล์ไม่อยู่ในรายการที่คาดไว้)` : "";
    lines.push(`สรุป: ภาพในเกม ${inList} จาก ${expected.size} ไฟล์ที่คาดไว้${tail}`);
  } else {
    lines.push(
      `สรุป: ภาพในเกม ${have.length} ไฟล์ (อ่านเอกสารใน art/ ไม่ได้ จึงไม่ได้ตรวจชื่อไฟล์และนับไฟล์ที่คาดไว้)`,
    );
  }

  return { exitCode: failed ? 1 : 0, report: lines.join("\n"), registry: scan.registry };
}

// ---------------------------------------------------------------------------
// Command line

function parseArgs(argv: string[]): ImportOptions {
  const options = defaultOptions();
  const keys: Record<string, keyof ImportOptions> = {
    "--inbox": "inboxDir",
    "--assets": "assetsDir",
    "--registry": "registryPath",
    "--data": "dataDir",
    "--docs": "docsDir",
  };
  for (let i = 0; i < argv.length; i += 2) {
    const key = keys[argv[i] ?? ""];
    const value = argv[i + 1];
    if (!key || value === undefined) throw new Error(`ไม่รู้จักตัวเลือก ${argv[i]}`);
    options[key] = resolve(value);
  }
  return options;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const result = runImport(parseArgs(process.argv.slice(2)));
  console.log(result.report);
  process.exitCode = result.exitCode;
}
