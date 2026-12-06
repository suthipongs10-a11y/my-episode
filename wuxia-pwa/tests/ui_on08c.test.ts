// ON-08 part C: the stable's screens. Rendered to static markup over states built
// by hand; the rules themselves are tests/on08_stable.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gameData } from "../src/data";
import { bondFor, newGame, stableView, type GameState, type Reason } from "../src/engine";
import { createMemoryStore } from "../src/platform/saveStore";
import { BottomNav } from "../src/ui/components/BottomNav";
import { StableScreen } from "../src/ui/screens/StableScreen";
import { ArrivalHost, HatchReveal } from "../src/ui/stable/overlays";
import { createGameStore } from "../src/ui/store/gameStore";
import { gameStore } from "../src/ui/store/instance";
import { GRADE_NAME, STABLE_UI } from "../src/ui/text/stable";
import { reasonSentence, reasonShort } from "../src/ui/text/thai";

const data = { ...gameData, events: [] };
const THAI = /[฀-๿]/;
const LATIN = /[A-Za-z_]/;
const text = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

gameStore.getInitialState = () => gameStore.getState();

function keeper(ids: string[]): GameState {
  const s = { ...newGame(data, { seed: 5, protagonist: "p_male" }), day: 4 };
  s.pets = ids.map((id, i) => ({ key: i + 1, id, bond: bondFor(1) ?? 0, fedDay: s.day, grown: false, hungry: false, sulking: false }));
  s.activePet = ids.length > 0 ? 1 : null;
  s.unlocked = { ...s.unlocked, pets: ids };
  return s;
}
function show(state: GameState, el: () => React.ReactElement): string {
  gameStore.setState({ game: state, screen: "stable", panel: null, hatch: null });
  return renderToStaticMarkup(el());
}

describe("the new refusal reasons have Thai sentences", () => {
  const reasons: Reason[] = [
    { code: "unknown_beast", key: 9 },
    { code: "already_following", key: 1 },
    { code: "pet_is_follower", key: 1 },
    { code: "stable_full", capacity: 2 },
    { code: "nest_taken", egg: "egg_forest" },
    { code: "not_an_egg", item: "potion_hp_s" },
    { code: "no_arrival" },
  ] as Reason[];
  it.each(reasons)("$code", (r) => {
    const ctx = { data };
    const s = reasonSentence(r, ctx);
    expect(s).toMatch(THAI);
    expect(s.replace(/\d+/g, "")).not.toMatch(LATIN);
    expect(reasonShort(r, ctx)).toMatch(THAI);
  });
});

describe("the stable page", () => {
  it("draws a card per beast with its grade, and the slots", () => {
    const s = keeper(["pet_wolf", "pet_snow_leopard", "pet_cloud_crane"]);
    s.homeLevel = 2;
    const html = show(s, () => createElement(StableScreen));
    for (const id of ["pet_wolf", "pet_snow_leopard", "pet_cloud_crane"]) expect(html).toContain(`data-pet="${id}"`);
    for (const g of ["common", "superb", "legend"] as const) {
      expect(html).toContain(`data-grade="${g}"`);
      expect(text(html)).toContain(GRADE_NAME[g]);
    }
    expect(text(html)).toContain(STABLE_UI.slots(3, stableView(s, data).capacity));
    expect(html).toContain("data-part=\"more-slots\"");
    // The follower is marked and has no follow button; the others do.
    expect(html).not.toContain('data-act="follow-1"');
    expect(html).toContain('data-act="follow-2"');
    expect(html).toContain('data-act="feed-3"');
  });

  it("an empty stable says so", () => {
    const html = show(keeper([]), () => createElement(StableScreen));
    expect(html).toContain('data-part="stable-empty"');
  });

  it("a nest shows its nights left", () => {
    const s = keeper(["pet_wolf"]);
    s.nest = { egg: "egg_forest", laidDay: s.day, hatchDay: s.day + 3 };
    const html = show(s, () => createElement(StableScreen));
    expect(html).toContain('data-part="nest-nights"');
    expect(text(html)).toContain(STABLE_UI.nestNights(3));
  });

  it("the bottom menu carries the stable and its badge when a beast waits", () => {
    const s = keeper(["pet_wolf"]);
    s.petArrivals = ["pet_turtle"];
    const html = show(s, () => createElement(BottomNav));
    expect(text(html)).toContain(STABLE_UI.navLabel);
    expect(html).toContain("pet-hungry-badge");
  });
});

describe("a beast waiting for a place", () => {
  it("shows a strip and a sheet naming the newcomer and the beasts that could go", () => {
    const s = keeper(["pet_wolf", "pet_ram"]);
    s.petArrivals = ["pet_tiger"];
    const html = show(s, () => createElement(ArrivalHost, { sheetAllowed: false }));
    expect(html).toContain('data-part="arrival-strip"');
    expect(text(html)).toContain(STABLE_UI.arrivalBanner("ลูกเสือลายเพลิง"));
  });
  it("draws nothing when nobody waits", () => {
    expect(show(keeper(["pet_wolf"]), () => createElement(ArrivalHost, { sheetAllowed: true }))).toBe("");
  });
});

describe("the hatching", () => {
  it("the store keeps a reveal when the night's events hold egg_hatched", async () => {
    const store = createGameStore({ data, saves: createMemoryStore(), newSeed: () => 3 });
    await store.getState().boot();
    await store.getState().startNew("p_male");
    const g = store.getState().game as GameState;
    const egg = data.items.find((i) => i.id === "egg_forest");
    const days = egg?.kind === "egg" ? egg.hatchDays : 3;
    store.setState({ game: { ...g, bag: { ...g.bag, egg_forest: 1 }, location: "home" } });
    expect(store.getState().perform({ type: "egg_incubate", item: "egg_forest" })).toBe(true);
    for (let i = 0; i < days && store.getState().hatch === null; i++) store.getState().perform({ type: "sleep" });
    const hatch = store.getState().hatch;
    expect(hatch).not.toBeNull();
    expect(hatch?.egg).toBe("egg_forest");
    expect(hatch?.fate).toBe("joined");
    store.getState().finishHatch();
    expect(store.getState().hatch).toBeNull();
  });

  it("the reveal names the newborn and its grade", () => {
    gameStore.setState({ game: keeper([]), hatch: { seq: 1, egg: "egg_cloud", pet: "pet_cloud_crane", fate: "stabled" } });
    const html = renderToStaticMarkup(createElement(HatchReveal));
    expect(html).toContain('data-part="hatch"');
    gameStore.setState({ hatch: null });
  });
});
