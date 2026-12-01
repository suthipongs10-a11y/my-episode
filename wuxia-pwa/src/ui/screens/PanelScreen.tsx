import { useGame } from "../store/useGame";
import { BrewScreen, CraftScreen, RecipesScreen } from "./AlchemyScreens";
import { BagScreen } from "./BagScreen";
import { ExploreScreen } from "./ExploreScreen";
import { HuntScreen } from "./HuntScreen";
import { MarketScreen } from "./MarketScreen";
import { NewsScreen } from "./NewsScreen";
import { SectExchangeScreen, SectHallScreen, SectTrainScreen, TournamentScreen } from "./SectScreens";

// What a panel button of a place opens, chosen by the panel's id from the
// engine (PanelId in src/engine/places.ts): the market's shop, the forest's
// hunting screen, the inn's news stall, or the house's storage, which is the same bag screen as the
// bottom menu's.
export function PanelScreen() {
  const panel = useGame((s) => s.panel);
  if (panel?.id === "hunt") return <HuntScreen />;
  if (panel?.id === "news") return <NewsScreen />;
  if (panel?.id === "explore") return <ExploreScreen />;
  // P4-01: interim screens of the apothecary and the craftsman
  if (panel?.id === "recipes") return <RecipesScreen />;
  if (panel?.id === "brew") return <BrewScreen />;
  if (panel?.id === "craft") return <CraftScreen />;
  // P4-02: interim screens of the sect yard
  if (panel?.id === "sect_exam") return <SectHallScreen />;
  if (panel?.id === "sect_train") return <SectTrainScreen />;
  if (panel?.id === "sect_exchange") return <SectExchangeScreen />;
  if (panel?.id === "tournament") return <TournamentScreen />;
  return panel?.id === "trade" ? <MarketScreen /> : <BagScreen />;
}
