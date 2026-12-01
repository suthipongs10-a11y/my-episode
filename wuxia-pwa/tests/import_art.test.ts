// Tests for scripts/import_art.ts. Every test works in its own temporary
// folders: the real art_inbox/ and public/assets/ are never touched. The zips
// and the fake WebP files are built here and are not committed.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { classifyEntry, runImport, type ImportOptions } from "../scripts/import_art";

// A WebP file that is only a header: RIFF + a VP8X chunk, which stores the
// canvas width and height directly. `pad` grows the file to a given size.
function fakeWebp(width: number, height: number, totalBytes = 30): Uint8Array {
  const buf = new Uint8Array(Math.max(30, totalBytes));
  const view = new DataView(buf.buffer);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, buf.length - 8, true);
  buf.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  buf.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  view.setUint32(16, 10, true);
  const w = width - 1;
  const h = height - 1;
  buf.set([w & 255, (w >> 8) & 255, (w >> 16) & 255], 24);
  buf.set([h & 255, (h >> 8) & 255, (h >> 16) & 255], 27);
  return buf;
}

const text = (s: string) => new TextEncoder().encode(s);

let root: string;
let opts: ImportOptions;

function writeZip(name: string, files: Record<string, Uint8Array>): void {
  writeFileSync(join(opts.inboxDir, name), zipSync(files));
}

function registryText(): string {
  return readFileSync(opts.registryPath, "utf8");
}

function registryFiles(): Record<string, { width: number; height: number; bytes: number }> {
  return JSON.parse(registryText()).files;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "import-art-"));
  // The tested folders sit one level down, so a path that escapes them lands
  // somewhere inside `root` that the tests can inspect.
  opts = {
    inboxDir: join(root, "work", "inbox"),
    assetsDir: join(root, "work", "assets"),
    registryPath: join(root, "work", "data", "art-manifest.json"),
    dataDir: join(root, "work", "data"),
    docsDir: join(root, "work", "docs"),
  };
  for (const d of [opts.inboxDir, opts.assetsDir, opts.dataDir, opts.docsDir]) {
    mkdirSync(d, { recursive: true });
  }
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("classifyEntry", () => {
  it("strips wrapper folders and accepts folder/name.webp", () => {
    expect(classifyEntry("pack/bg/bg_a.webp")).toEqual({ kind: "accept", folder: "bg", file: "bg_a.webp" });
    expect(classifyEntry("a/b/c/icon/w_x1.webp")).toEqual({ kind: "accept", folder: "icon", file: "w_x1.webp" });
    expect(classifyEntry("bg\\bg_a.webp")).toEqual({ kind: "accept", folder: "bg", file: "bg_a.webp" });
  });

  it("ignores directories, junk, manifest and sheets without a skip", () => {
    expect(classifyEntry("bg/").kind).toBe("dir");
    expect(classifyEntry("__MACOSX/bg/._bg_a.webp").kind).toBe("junk");
    expect(classifyEntry("bg/.DS_Store").kind).toBe("junk");
    expect(classifyEntry("wrap/manifest.csv").kind).toBe("manifest");
    expect(classifyEntry("wrap/icon/_sheets/sheet_a.webp").kind).toBe("sheet");
  });

  it("skips what does not fit", () => {
    expect(classifyEntry("../outside.webp").kind).toBe("skip");
    expect(classifyEntry("misc/x.webp").kind).toBe("skip");
    expect(classifyEntry("bg/bg_a.png").kind).toBe("skip");
    expect(classifyEntry("bg/Bg_A.webp").kind).toBe("skip");
    expect(classifyEntry("bg/bg a.webp").kind).toBe("skip");
    expect(classifyEntry("bg/sub/bg_a.webp").kind).toBe("skip");
    expect(classifyEntry("bg/../../x/bg_a.webp").kind).toBe("skip");
  });

  it("never lets a path climb out: only folder/name survives", () => {
    expect(classifyEntry("../../bg/bg_a.webp")).toEqual({ kind: "accept", folder: "bg", file: "bg_a.webp" });
  });
});

describe("runImport with one zip holding every awkward case (criterion 3)", () => {
  it("handles all of them and reports each", () => {
    writeFileSync(
      join(opts.docsDir, "ART_PACK_01_test.md"),
      "| 1 | `bg_ok.webp` | x |\n| 2 | `bg_wrong_size.webp` | x |\n| 3 | `bg_big.webp` | x |\n| 4 | `bg_wrong_csv.webp` | x |\n| 5 | `icon_ok.webp` | x |\n| 6 | `sheet_a.webp` | x |\n",
    );
    writeZip("art_pack_01_test.zip", {
      "wrapper/bg/bg_ok.webp": fakeWebp(1536, 1024, 5000),
      "wrapper/bg/bg_wrong_size.webp": fakeWebp(1000, 700),
      "wrapper/bg/bg_big.webp": fakeWebp(1536, 1024, 400 * 1024 + 1),
      "wrapper/bg/bg_wrong_csv.webp": fakeWebp(1536, 1024, 2000),
      "wrapper/bg/bg_typo.webp": fakeWebp(1536, 1024),
      "wrapper/icon/icon_ok.webp": fakeWebp(256, 256),
      "wrapper/icon/_sheets/sheet_a.webp": fakeWebp(2048, 2048),
      "wrapper/bg/bg_market.png": text("\x89PNG not really"),
      "../outside.webp": fakeWebp(1536, 1024),
      "../../far_outside.webp": fakeWebp(1536, 1024),
      "__MACOSX/wrapper/bg/._bg_ok.webp": text("junk"),
      "wrapper/.DS_Store": text("junk"),
      "wrapper/manifest.csv": text(
        "file,width,height,bytes\nbg/bg_ok.webp,1536,1024,5000\nbg_wrong_csv.webp,1,2,3\n",
      ),
    });

    const result = runImport(opts);
    expect(result.exitCode).toBe(0);
    const files = registryFiles();

    // wrapper folder stripped, correct file imported with measured size
    expect(existsSync(join(opts.assetsDir, "bg", "bg_ok.webp"))).toBe(true);
    expect(files["bg/bg_ok.webp"]).toEqual({ width: 1536, height: 1024, bytes: 5000 });
    expect(result.report).not.toMatch(/bg\/bg_ok\.webp\s/);

    // wrong dimensions: imported, with a warning
    expect(files["bg/bg_wrong_size.webp"]).toEqual({ width: 1000, height: 700, bytes: 30 });
    expect(result.report).toContain("bg/bg_wrong_size.webp  กว้างสูง 1000×700 ไม่ตรงสเปก 1536×1024");

    // too big: imported, with a warning
    expect(files["bg/bg_big.webp"]?.bytes).toBe(400 * 1024 + 1);
    expect(result.report).toContain("bg/bg_big.webp  ขนาดไฟล์ 401 KB เกิน 400 KB");

    // name not in the docs: imported, with a warning
    expect(files["bg/bg_typo.webp"]).toBeDefined();
    expect(result.report).toContain("bg/bg_typo.webp  ชื่อนี้ไม่อยู่ในเอกสารแพ็กภาพ");

    // sheets: not imported, not mentioned as a warning or skip
    expect(existsSync(join(opts.assetsDir, "icon", "_sheets"))).toBe(false);
    expect(files["icon/sheet_a.webp"]).toBeUndefined();
    expect(result.report).not.toContain("sheet_a");

    // png: skipped, with a reason
    expect(existsSync(join(opts.assetsDir, "bg", "bg_market.png"))).toBe(false);
    expect(result.report).toContain("bg_market.png  ไม่ใช่ไฟล์ WebP");

    // path escapes: nothing written outside the assets folder
    expect(existsSync(join(root, "work", "outside.webp"))).toBe(false);
    expect(existsSync(join(root, "outside.webp"))).toBe(false);
    expect(existsSync(join(root, "far_outside.webp"))).toBe(false);
    expect(readdirSync(join(root, "work")).sort()).toEqual(["assets", "data", "docs", "inbox"]);
    expect(readdirSync(root)).toEqual(["work"]);
    expect(readdirSync(opts.assetsDir).sort()).toEqual(["bg", "icon"]);

    // junk: silent
    expect(result.report).not.toContain("DS_Store");
    expect(result.report).not.toContain("MACOSX");

    // manifest.csv wrong: warning, and the registry holds the measured values
    expect(result.report).toContain("bg/bg_wrong_csv.webp  manifest.csv ไม่ตรงกับไฟล์จริง");
    expect(files["bg/bg_wrong_csv.webp"]).toEqual({ width: 1536, height: 1024, bytes: 2000 });

    // the import-line counts the sheet separately
    expect(result.report).toContain("นำเข้า 6 ไฟล์ (ใหม่ 6 แทนที่ 0)");
    expect(result.report).toContain("ไม่นำเข้า 1 ไฟล์");
  });

  it("keys come out sorted, and the zip is left where it was", () => {
    writeZip("a.zip", {
      "ui/ui_z.webp": fakeWebp(1024, 1024),
      "bg/bg_b.webp": fakeWebp(1536, 1024),
      "bg/bg_a.webp": fakeWebp(1536, 1024),
    });
    runImport(opts);
    expect(Object.keys(registryFiles())).toEqual(["bg/bg_a.webp", "bg/bg_b.webp", "ui/ui_z.webp"]);
    expect(existsSync(join(opts.inboxDir, "a.zip"))).toBe(true);
  });
});

describe("runImport is repeatable (criterion 4)", () => {
  it("gives a byte-identical registry on a second run", () => {
    writeZip("a.zip", {
      "wrap/bg/bg_a.webp": fakeWebp(1536, 1024, 900),
      "wrap/char/h01_x.webp": fakeWebp(1024, 1536),
      "wrap/manifest.csv": text("file,width,height,bytes\nbg_a.webp,1,1,1\n"),
    });
    const first = runImport(opts);
    const firstText = registryText();
    const second = runImport(opts);
    expect(registryText()).toBe(firstText);
    expect(first.report).toContain("ใหม่ 2 แทนที่ 0");
    expect(second.report).toContain("ใหม่ 0 แทนที่ 2 ในนี้เหมือนเดิมทุกไบต์ 2");
  });

  it("replaces an older image with the newer one", () => {
    writeZip("a.zip", { "bg/bg_a.webp": fakeWebp(1536, 1024, 100) });
    runImport(opts);
    writeZip("a.zip", { "bg/bg_a.webp": fakeWebp(1536, 1024, 200) });
    const r = runImport(opts);
    expect(r.report).toContain("แทนที่ 1");
    expect(registryFiles()["bg/bg_a.webp"]?.bytes).toBe(200);
  });
});

describe("registry is built from the folder, not from the import (criterion 3, 9)", () => {
  it("lists hand-placed files, drops deleted ones, and runs with an empty inbox", () => {
    mkdirSync(join(opts.assetsDir, "monster"), { recursive: true });
    writeFileSync(join(opts.assetsDir, "monster", "m01_hand.webp"), fakeWebp(1024, 1024, 77));
    writeFileSync(join(opts.assetsDir, "monster", "notes.txt"), "not an image");
    const r = runImport(opts);
    expect(r.exitCode).toBe(0);
    expect(r.report).toContain("สรุป:");
    expect(Object.keys(registryFiles())).toEqual(["monster/m01_hand.webp"]);
    rmSync(join(opts.assetsDir, "monster", "m01_hand.webp"));
    runImport(opts);
    expect(registryFiles()).toEqual({});
  });
});

describe("pictures the game data points at but that do not exist (criterion 5)", () => {
  it("lists only the missing one, however deep the reference sits", () => {
    writeZip("a.zip", { "monster/m01_here.webp": fakeWebp(1024, 1024) });
    mkdirSync(join(opts.dataDir, "events"), { recursive: true });
    writeFileSync(
      join(opts.dataDir, "events", "e.json"),
      JSON.stringify({ a: [{ deep: { art: "monster/m01_here.webp" } }, { art: "monster/m02_gone.webp" }], note: "not a path" }),
    );
    writeFileSync(join(opts.dataDir, "other.json"), JSON.stringify({ img: "monster/m02_gone.webp" }));
    const r = runImport(opts);
    expect(r.report).toContain("ภาพที่ข้อมูลเกมอ้างถึงแต่ยังไม่มีไฟล์ 1 รายการ");
    expect(r.report).toContain("  monster/m02_gone.webp");
    expect(r.report).not.toContain("  monster/m01_here.webp");
  });

  it("prints no such section when nothing is missing", () => {
    writeFileSync(join(opts.dataDir, "x.json"), JSON.stringify({ a: 1 }));
    expect(runImport(opts).report).not.toContain("ภาพที่ข้อมูลเกมอ้างถึง");
  });
});

describe("failures and edge cases", () => {
  it("exits 1 for a broken zip but still imports the good one", () => {
    writeFileSync(join(opts.inboxDir, "a_broken.zip"), "this is not a zip");
    writeZip("b_good.zip", { "bg/bg_a.webp": fakeWebp(1536, 1024) });
    const r = runImport(opts);
    expect(r.exitCode).toBe(1);
    expect(r.report).toContain("a_broken.zip");
    expect(r.report).toContain("เปิด zip ไม่ได้");
    expect(registryFiles()["bg/bg_a.webp"]).toBeDefined();
  });

  it("skips a .webp that is really something else", () => {
    writeZip("a.zip", { "bg/bg_a.webp": text("\x89PNG\r\n\x1a\nnot webp") });
    const r = runImport(opts);
    expect(r.exitCode).toBe(0);
    expect(r.report).toContain("bg/bg_a.webp  ไม่ใช่ไฟล์ WebP");
    expect(existsSync(join(opts.assetsDir, "bg", "bg_a.webp"))).toBe(false);
  });

  it("skips the name check and says so when the docs cannot be read", () => {
    rmSync(opts.docsDir, { recursive: true });
    writeZip("a.zip", { "bg/bg_a.webp": fakeWebp(1536, 1024) });
    const r = runImport(opts);
    expect(r.exitCode).toBe(0);
    expect(r.report).toContain("อ่านเอกสารใน art/ ไม่ได้");
    expect(r.report).not.toContain("ไม่อยู่ในเอกสาร");
  });

  it("reports the count against the expected names", () => {
    writeFileSync(join(opts.docsDir, "ART_PACK_01_t.md"), "`bg_a.webp` `bg_b.webp` `sheet_a.webp`");
    writeZip("a.zip", { "bg/bg_a.webp": fakeWebp(1536, 1024) });
    expect(runImport(opts).report).toContain("สรุป: ภาพในเกม 1 จาก 2 ไฟล์ที่คาดไว้");
  });

  it("an empty inbox exits 0 and still prints the summary", () => {
    const r = runImport(opts);
    expect(r.exitCode).toBe(0);
    expect(r.report).toContain("สรุป:");
  });
});
