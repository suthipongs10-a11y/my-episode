import { type ScreenId } from "../store/gameStore";
import { gameActions, useGame } from "../store/useGame";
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
];

// Touching the screen you are already on goes back to the game.
export function BottomNav() {
  const current = useGame((s) => s.screen);
  return (
    <nav className="bottom-nav" aria-label="เมนูหลัก">
      {NAV_ITEMS.map((item) => {
        const active = current === item.screen;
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
          </button>
        );
      })}
    </nav>
  );
}
