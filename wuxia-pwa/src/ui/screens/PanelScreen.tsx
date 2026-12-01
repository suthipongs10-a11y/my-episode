import { useGame } from "../store/useGame";
import { BagScreen } from "./BagScreen";
import { MarketScreen } from "./MarketScreen";

// What a panel button of a place opens, chosen by the panel's id from the
// engine (PanelId in src/engine/places.ts): the market's shop, or the house's
// storage, which is the same bag screen as the bottom menu's.
export function PanelScreen() {
  const panel = useGame((s) => s.panel);
  return panel?.id === "trade" ? <MarketScreen /> : <BagScreen />;
}
