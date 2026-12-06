import { useMemo } from "react";
import { stableView } from "../../engine";
import { type ScreenId } from "../store/gameStore";
import { data } from "../store/instance";
import { gameActions, useGame } from "../store/useGame";
import { PET_UI } from "../text/phase4";
import { STABLE_UI } from "../text/stable";
import { BESTIARY_TEXT, TESTER_TEXT } from "../text/thai";
import { Art } from "./Art";

interface NavItem {
  screen: ScreenId;
  label: string;
  icon: string;
}

// The menu at the foot of every game screen. A new top-level screen of the game
// (skills, quests ...) is one more line here plus its entry in screens/registry.tsx.
export const NAV_ITEMS: readonly NavItem[] = [
  { screen: "map", label: "แผนที่", icon: "icon/nav_map.webp" },
  { screen: "character", label: "ตัวละคร", icon: "icon/nav_character.webp" },
  { screen: "bag", label: "สัมภาระ", icon: "icon/nav_bag.webp" },
  { screen: "bestiary", label: BESTIARY_TEXT.navLabel, icon: "icon/nav_bestiary.webp" },
];

// The companion beast's page joins the menu once the player has one (P4-04).
const PET_ITEM: NavItem = { screen: "stable", label: STABLE_UI.navLabel, icon: "icon/nav_pet.webp" };

// Touching the screen you are already on goes back to the game.
const TESTER_ITEM: NavItem = { screen: "tester", label: TESTER_TEXT.navLabel, icon: "icon/nav_settings.webp" };

// The tester's button exists only on a page opened with ?dev=1.
export function BottomNav() {
  const current = useGame((s) => s.screen);
  const dev = useGame((s) => s.dev);
  const game = useGame((s) => s.game);
  const stable = useMemo(() => (game ? stableView(game, data) : null), [game]);
  const has = stable !== null && (stable.pets.length > 0 || stable.nest !== null || stable.arrivals.length > 0 || stable.eggs.length > 0);
  const needs = stable !== null && (stable.arrivals.length > 0 || stable.pets.some((p) => p.following && p.hungry));
  const items = [...NAV_ITEMS, ...(has ? [PET_ITEM] : []), ...(dev ? [TESTER_ITEM] : [])];
  return (
    <nav className="bottom-nav" aria-label="เมนูหลัก" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
      {items.map((item) => {
        const active = current === item.screen || (item.screen === "stable" && current === "pet");
        return (
          <button
            key={item.screen}
            type="button"
            className={`nav-button${active ? " is-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => gameActions().go(active ? "play" : item.screen)}
          >
            <Art path={item.icon} alt="" className="icon icon-32" />
            <span>{item.label}</span>
            {item.screen === "stable" && needs ? <i className="nav-badge" data-part="pet-hungry-badge" aria-label={PET_UI.hungryChip} /> : null}
          </button>
        );
      })}
    </nav>
  );
}
