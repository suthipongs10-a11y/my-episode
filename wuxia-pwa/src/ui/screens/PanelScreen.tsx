import { useGame } from "../store/useGame";
import { BagScreen } from "./BagScreen";
import { BrewScreen } from "./BrewScreen";
import { CraftScreen } from "./CraftScreen";
import { ExploreScreen } from "./ExploreScreen";
import { HuntScreen } from "./HuntScreen";
import { JourneyScreen } from "./JourneyScreen";
import { MarketScreen } from "./MarketScreen";
import { NewsScreen } from "./NewsScreen";
import { RecipesScreen } from "./RecipesScreen";
import { SectScreen } from "./SectScreen";
import { TournamentScreen } from "./TournamentScreen";

// What a panel button of a place opens, chosen by the panel's id from the
// engine (PanelId in src/engine/places.ts): the market's shop, the forest's
// hunting screen, the inn's news stall, the apothecary's recipes and furnace, the
// craftsman, the sect yard's page and the tournament, or the house's storage,
// which is the same bag screen as the bottom menu's.
export function PanelScreen() {
  const panel = useGame((s) => s.panel);
  switch (panel?.id) {
    case "hunt":
      return <HuntScreen />;
    case "news":
      return <NewsScreen />;
    case "explore":
      return <ExploreScreen />;
    case "recipes":
      return <RecipesScreen />;
    case "brew":
      return <BrewScreen />;
    case "craft":
      return <CraftScreen />;
    // The sect yard's four buttons open the same page; the one pressed says which part is open first.
    case "sect_exam":
    case "sect_train":
    case "sect_exchange":
      return <SectScreen focus={panel.id} />;
    case "tournament":
      return <TournamentScreen />;
    case "trade":
      return <MarketScreen />;
    // ON-09: the village square's road list
    case "journey":
      return <JourneyScreen />;
    default:
      return <BagScreen />;
  }
}
