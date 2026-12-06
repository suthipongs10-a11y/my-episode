// P1-01 task 1: place actions carry an id and the original label, ids are
// unique across locations.json, and the validator says so when they are not.
import { describe, expect, it } from "vitest";
import { LOCATION_ACTION_IDS } from "../src/schema";
import { problemsWith, realData } from "./fixtures_data";

const locations = JSON.parse(realData["locations.json"] ?? "[]") as { id: string; actions: { id: string; label: string }[] }[];

describe("locations.json actions", () => {
  it("have the ids of the work order, in order, with the original labels", () => {
    expect(Object.fromEntries(locations.map((l) => [l.id, l.actions.map((a) => `${a.id}=${a.label}`)]))).toEqual({
      village_square: ["work=รับงานจากผู้เฒ่า", "talk=คุยกับชาวบ้าน", "board=ป้ายประกาศ", "journey=ออกเดินทาง"],
      // P3-08 added the breakthrough, which opens its own screen.
      // P4-08 added training a core stat, at home and at the sect yard (an id each: ids are unique in the file).
      home: ["meditate=นั่งฝึก", "sleep=นอน", "storage=เก็บของ", "upgrade_home=อัปเกรดเรือน", "breakthrough=ทะลวงขั้น", "home_brew=ปรุงยาที่เตาเรือน", "train_stat=ฝึกค่าพลัง"],
      inn: ["buy_news=ซื้อข่าวอสูร", "quests=รับภารกิจ", "rumors=ฟังข่าวลือ", "inn_rest=เช่าห้องพักค้างคืน"],
      market: ["trade=ซื้อขายของ อาวุธ วัตถุดิบ", "craft=สั่งทำของกับช่าง"],
      apothecary: ["learn_recipe=เรียนสูตร", "brew=ปรุงยา", "sell_pills=ขายยา"],
      sect_yard: ["sect_exam=สอบเข้า", "sect_train=ฝึก", "sect_exchange=แลกวิชา", "tournament=ประลอง", "sect_train_stat=ฝึกค่าพลัง"],
      forest: ["hunt=ล่าอสูร", "gather=เก็บวัตถุดิบ", "explore=สำรวจ"],
      tomb: ["delve=ลงสำรวจ"],
    });
  });

  it("use every known id exactly once", () => {
    expect(locations.flatMap((l) => l.actions.map((a) => a.id)).sort()).toEqual([...LOCATION_ACTION_IDS].sort());
  });
});

describe("validator: place actions", () => {
  it("reports an id used twice in the file, at the second use", () => {
    const p = problemsWith("locations.json", (d) => { d[2].actions[0].id = "work"; });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ file: "locations.json", path: "[2].actions[0].id", entry: "inn" });
    expect(p[0]?.message).toContain("village_square");
  });

  it("reports an id twice in one place", () => {
    const p = problemsWith("locations.json", (d) => { d[1].actions[1].id = "meditate"; });
    expect(p.map((x) => x.path)).toEqual(["[1].actions[1].id"]);
  });

  it("rejects an id the engine does not know, a plain string, and a missing label", () => {
    expect(problemsWith("locations.json", (d) => { d[0].actions[0].id = "fish"; }).map((x) => x.path)).toEqual([
      "[0].actions[0].id",
    ]);
    expect(problemsWith("locations.json", (d) => { d[0].actions[0] = "รับงาน"; }).map((x) => x.path)).toEqual([
      "[0].actions[0]",
    ]);
    expect(problemsWith("locations.json", (d) => { delete d[0].actions[0].label; }).map((x) => x.path)).toEqual([
      "[0].actions[0].label",
    ]);
  });
});
