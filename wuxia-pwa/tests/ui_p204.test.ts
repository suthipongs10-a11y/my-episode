// P2-04: the bestiary's navigation in the store, its Thai text, and the rule
// that its screens ask the engine instead of reading the monster data.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { bestiaryView, newsView } from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { createGameStore } from "../src/ui/store/gameStore";
import { BESTIARY_TEXT as T, KNOWLEDGE_NAME, NEWS_TEXT } from "../src/ui/text/thai";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(resolve(here, "../src/ui", rel), "utf8");

async function started() {
  const store = createGameStore({ data: gameData, saves: createMemoryStore(), newSeed: () => 7, dev: true });
  await store.getState().boot();
  await store.getState().startNew("p_male");
  return { s: () => store.getState() };
}

describe("bestiary navigation", () => {
  it("a page opened from another screen goes back there; one opened from the list goes back to the list", async () => {
    const { s } = await started();
    s().go("map");
    s().openMonster("m01_rat_ironfang");
    expect(s().screen).toBe("bestiary");
    s().closeMonster();
    expect(s().screen).toBe("map");
    expect(s().bestiaryMonster).toBeNull();

    s().go("bestiary");
    s().openMonster("m01_rat_ironfang");
    s().closeMonster();
    expect(s().screen).toBe("bestiary");
    expect(s().bestiaryMonster).toBeNull();
  });

  it("the menu button always shows the list", async () => {
    const { s } = await started();
    s().openMonster("m01_rat_ironfang");
    s().go("map");
    s().go("bestiary");
    expect(s().bestiaryMonster).toBeNull();
  });
});

describe("knowledge notice", () => {
  it("buying news raises a notice naming what the engine said; a refused purchase raises none", async () => {
    const { s } = await started();
    s().perform({ type: "travel", to: "inn" });
    const offer = newsView(s().game!, gameData)[0]!;
    expect(s().perform({ type: "buy_news", monster: offer.monster.id, level: offer.level })).toBe(true);
    expect(s().toast?.items).toEqual([{ monster: offer.monster.id, level: offer.level }]);
    const seq = s().toast?.seq ?? 0;
    s().dismissToast();
    expect(s().toast).toBeNull();
    // Coins are 20 at the start; a second piece of news at 30 is refused.
    expect(s().perform({ type: "buy_news", monster: offer.monster.id, level: 2 })).toBe(false);
    expect(s().toast).toBeNull();
    expect(seq).toBeGreaterThan(0);
    expect(bestiaryView(s().game!, gameData).map((e) => e.card.id)).toContain(offer.monster.id);
  });
});

describe("bestiary text", () => {
  it("has four distinct names for the four levels", () => {
    expect(new Set(KNOWLEDGE_NAME).size).toBe(4);
  });

  it("says a trigger as a sentence, never as raw numbers", () => {
    expect(T.trigger({ type: "hpBelow", value: 0.5 })).toBe("เมื่อเลือดต่ำกว่าครึ่ง");
    expect(T.trigger({ type: "hpBelow", value: 0.4 })).toContain("40");
    expect(T.trigger({ type: "hpBelow", value: 0.15, once: true })).toContain("ครั้งเดียว");
    expect(T.trigger({ type: "turn", first: 4, every: 4 })).toBe("ทุก 4 ตา เริ่มตาที่ 4");
    expect(T.trigger({ type: "turn", first: 6 })).toContain("ตาที่ 6");
  });

  it("counts wins for normal monsters and fights for stronger ones", () => {
    expect(T.nextWins(2, 2)).toContain("ชนะอีก 2 ครั้ง");
    expect(T.nextFights(2, 3)).toContain("สู้อีก 2 ครั้ง");
    expect(T.nextFights(2, 3)).not.toContain("ชนะอีก");
  });

  it("never states how many kinds the game has", () => {
    expect(T.summary(3, 1)).toBe("พบแล้ว 3 ชนิด รู้แจ้ง 1 ชนิด");
    expect(NEWS_TEXT.emptyHow).not.toMatch(/\d/);
  });
});

describe("bestiary screens hold no monster data", () => {
  it.each(["screens/BestiaryScreen.tsx", "screens/NewsScreen.tsx", "bestiary/MonsterPage.tsx", "bestiary/parts.tsx"])(
    "%s does not import or read the monster data",
    (file) => {
      const src = read(file);
      expect(src).not.toMatch(/monsters\.json/);
      expect(src).not.toMatch(/data\.monsters/);
    },
  );
});
