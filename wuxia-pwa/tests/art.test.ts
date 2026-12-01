import { describe, expect, it } from "vitest";
import { artColor, artLabel, resolveArt, type ArtRegistry } from "../src/ui/art";

const registry: ArtRegistry = {
  version: 1,
  files: {
    "bg/bg_title.webp": { width: 1536, height: 1024, bytes: 318204 },
  },
};

describe("resolveArt", () => {
  it("returns the real image with its size when it is registered", () => {
    expect(resolveArt("bg/bg_title.webp", registry, "/")).toEqual({
      kind: "image",
      url: "/assets/bg/bg_title.webp",
      width: 1536,
      height: 1024,
    });
  });

  it("puts the base URL in front, with or without a trailing slash", () => {
    const a = resolveArt("bg/bg_title.webp", registry, "/game/");
    const b = resolveArt("bg/bg_title.webp", registry, "/game");
    expect(a).toMatchObject({ url: "/game/assets/bg/bg_title.webp" });
    expect(b).toMatchObject({ url: "/game/assets/bg/bg_title.webp" });
  });

  it("returns a placeholder with the code as its label when not registered", () => {
    const p = resolveArt("monster/m01_rat_ironfang.webp", registry, "/");
    expect(p.kind).toBe("placeholder");
    if (p.kind !== "placeholder") return;
    expect(p.label).toBe("m01_rat_ironfang");
    expect(p.color).toMatch(/^hsl\(/);
  });

  it("is not fooled by names on Object.prototype", () => {
    expect(resolveArt("__proto__", registry, "/").kind).toBe("placeholder");
    expect(resolveArt("constructor", registry, "/").kind).toBe("placeholder");
  });

  it.each([
    ["bg/bg_missing.webp", 3, 2],
    ["cg/cg_missing.webp", 3, 2],
    ["char/h01_missing.webp", 2, 3],
    ["monster/m99_missing.webp", 1, 1],
    ["pet/pet_missing_1.webp", 1, 1],
    ["icon/w_missing.webp", 1, 1],
    ["ui/ui_missing.webp", 1, 1],
  ])("%s has aspect %i:%i", (path, w, h) => {
    const p = resolveArt(path, registry, "/");
    expect(p).toMatchObject({
      kind: "placeholder",
      aspect: { width: w, height: h },
      aspectRatio: `${w} / ${h}`,
    });
  });
});

describe("artLabel", () => {
  it("drops folder and extension", () => {
    expect(artLabel("monster/m01_rat_ironfang.webp")).toBe("m01_rat_ironfang");
    expect(artLabel("bg_title.webp")).toBe("bg_title");
  });
});

describe("artColor", () => {
  it("gives the same colour for the same path every time", () => {
    const first = artColor("monster/m01_rat_ironfang.webp");
    for (let i = 0; i < 5; i++) expect(artColor("monster/m01_rat_ironfang.webp")).toBe(first);
    expect(first).toBe("hsl(" + first.slice(4));
  });

  it("gives different folders different tones", () => {
    const hue = (p: string) => Number(/hsl\((\d+)/.exec(artColor(p))?.[1]);
    // Circular mean over several names, so the per-name offset averages out
    // and the wrap-around at 360 degrees does not matter.
    const mean = (folder: string) => {
      let x = 0;
      let y = 0;
      for (let i = 0; i < 40; i++) {
        const r = (hue(`${folder}/x${i}.webp`) * Math.PI) / 180;
        x += Math.cos(r);
        y += Math.sin(r);
      }
      return (Math.atan2(y, x) * 180) / Math.PI;
    };
    const folders = ["bg", "char", "monster", "pet", "cg", "icon", "ui"];
    const means = folders.map(mean);
    for (let i = 0; i < means.length; i++) {
      for (let j = i + 1; j < means.length; j++) {
        const d = Math.abs((means[i] ?? 0) - (means[j] ?? 0)) % 360;
        expect(Math.min(d, 360 - d)).toBeGreaterThan(30);
      }
    }
  });

  it("tells codes in the same folder apart", () => {
    const names = Array.from({ length: 20 }, (_, i) => `monster/m${String(i + 1).padStart(2, "0")}_x.webp`);
    const colours = new Set(names.map(artColor));
    expect(colours.size).toBeGreaterThanOrEqual(18);
  });

  it("stays dark enough for light text", () => {
    for (let i = 0; i < 200; i++) {
      const l = Number(/(\d+)%\)$/.exec(artColor(`bg/n${i}.webp`))?.[1]);
      expect(l).toBeLessThanOrEqual(36);
    }
  });
});
