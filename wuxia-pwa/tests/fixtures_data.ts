// Test helpers: the real data files as text, read once, and a way to break a
// copy of one of them in memory. Nothing here writes to disk.
import { readFileSync } from "node:fs";
import { type Problem, REQUIRED_FILES, validateData } from "../src/schema/validate";

/**
 * The 9 required data files as text. Event files and anything else on disk
 * are left out on purpose, so these tests do not change when Phase 3 adds
 * events; a stray file on disk is the validate step's job to report.
 */
export const realData: Readonly<Record<string, string>> = Object.fromEntries(
  REQUIRED_FILES.map((f) => [f, readFileSync(new URL(`../src/data/${f}`, import.meta.url), "utf8")]),
);

// Parsed JSON is edited freely by the tests, so it is loosely typed on purpose.
export type Json = any;

/** Validate the real data with `file` changed by `edit`, or with extra files added. */
export function problemsWith(
  file: string,
  edit: (data: Json) => void,
  extra: Record<string, string> = {},
): Problem[] {
  const copy: Record<string, string> = { ...realData, ...extra };
  const data = JSON.parse(copy[file] ?? "null") as Json;
  edit(data);
  copy[file] = JSON.stringify(data);
  return validateData(copy).problems;
}

/** The example event from the P0-04 work order. Test text, not game content. */
export function exampleEvent(): Json {
  return {
    id: "t04_spirit_grass_cliff",
    template: "T04",
    title: "หญ้าปราณในหุบหมอก",
    when: {
      location: "forest", depth: 2, slots: ["dawn"],
      realmMin: 3, flagsNot: ["t04_spirit_grass_done"], weight: 10,
    },
    text: "เจ้าพบหญ้าปราณอายุสิบปีขึ้นอยู่ริมหน้าผา แต่มีรอยเท้าคนอีกกลุ่มมุ่งมาทางเดียวกัน และได้กลิ่นสาบอสูรจากพุ่มไม้",
    art: "bg/bg_forest_mid.webp",
    choices: [
      {
        label: "ปีนไปเก็บทันที",
        check: { stat: "wit", dc: 12 },
        onSuccess: { text: "เจ้าได้หญ้าปราณมาก่อนที่ใครจะมาถึง", effects: [{ give: "mat_spirit_herb", qty: 2 }] },
        onFail: { text: "หินใต้เท้าเจ้าร่วง หมาป่าขนเงินสองตัวก้าวออกจากพุ่มไม้", effects: [{ fight: "m05_wolf_silverfur", count: 2 }] },
      },
      {
        label: "ซุ่มรอให้อีกกลุ่มสู้กับอสูรก่อน",
        result: {
          text: "เจ้ารอจนเสียงต่อสู้เงียบลง แล้วเก็บของที่เหลืออยู่",
          effects: [
            { give: "mat_beast_core_low", qty: 1 },
            { virtue: -5 },
            { setFlag: "rival_remembers_you" },
          ],
        },
      },
    ],
  };
}

export { validateData };
