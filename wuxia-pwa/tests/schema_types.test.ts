// Compile-time and source checks on src/schema/: the exported types contain no
// `any`, the art manifest type still fits the P0-02 registry, and the folder
// imports neither React nor the DOM. The type assertions fail `npm run
// typecheck`, not the test run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type * as S from "../src/schema";
import type { ArtRegistry } from "../src/ui/art";

type IsAny<T> = 0 extends 1 & T ? true : false;
/** true when T, or anything inside it, is `any`. */
type HasAny<T, Depth extends unknown[] = []> = Depth["length"] extends 8
  ? false
  : IsAny<T> extends true
    ? true
    : T extends readonly (infer U)[]
      ? HasAny<U, [...Depth, 0]>
      : T extends object
        ? true extends { [K in keyof T]-?: HasAny<T[K], [...Depth, 0]> }[keyof T]
          ? true
          : false
        : false;
type NoAny<T> = HasAny<T> extends false ? true : never;

const exportedTypesHaveNoAny: [
  NoAny<S.Realm>, NoAny<S.Location>, NoAny<S.Monster>, NoAny<S.Skill>, NoAny<S.Item>,
  NoAny<S.Recipe>, NoAny<S.Npc>, NoAny<S.Pet>, NoAny<S.GameEvent>, NoAny<S.ArtManifest>,
  NoAny<S.EventEffect>, NoAny<S.EventChoice>, NoAny<S.Condition>, NoAny<S.GameData>,
  NoAny<S.ValidationReport>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true];

// The parsed manifest must still be usable where <Art> expects its registry.
const manifestFitsRegistry = (m: S.ArtManifest): ArtRegistry => m;

describe("src/schema", () => {
  it("exports types without any (checked by tsc)", () => {
    expect(exportedTypesHaveNoAny.every(Boolean)).toBe(true);
    expect(typeof manifestFitsRegistry).toBe("function");
  });

  it("does not import React or touch the DOM", () => {
    const dir = fileURLToPath(new URL("../src/schema", import.meta.url));
    const bad: string[] = [];
    for (const name of readdirSync(dir)) {
      const src = readFileSync(join(dir, name), "utf8");
      if (/from\s+["']react(?:-dom)?(?:\/[^"']*)?["']/.test(src)) bad.push(`${name}: react import`);
      if (/(?<![\w$.])(?:document|window)\s*\./.test(src)) bad.push(`${name}: DOM access`);
      if (/from\s+["']node:/.test(src)) bad.push(`${name}: node import`);
    }
    expect(bad).toEqual([]);
  });
});
