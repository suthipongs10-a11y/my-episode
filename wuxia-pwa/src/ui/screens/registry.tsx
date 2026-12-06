// Every screen of the game, in one table. App.tsx draws whichever one the store
// names. A new screen is: add its id to ScreenId (store/gameStore.ts), write the
// component in this folder, add one entry here. The compiler refuses until all
// three exist.
//
//   chrome "bare"  the screen fills the column by itself (title, new game)
//   chrome "game"  inside the game shell: status bar on top, bottom menu below
import type { ComponentType } from "react";
import type { ScreenId } from "../store/gameStore";
import { AuctionScreen } from "./AuctionScreen";
import { BagScreen } from "./BagScreen";
import { BattleScreen } from "./BattleScreen";
import { BestiaryScreen } from "./BestiaryScreen";
import { BreakthroughScreen } from "./BreakthroughScreen";
import { CentralMarketScreen } from "./CentralMarketScreen";
import { CharacterScreen } from "./CharacterScreen";
import { ChatScreen } from "./ChatScreen";
import { BoardsScreen } from "./BoardsScreen";
import { LadderScreen } from "./LadderScreen";
import { LoadoutScreen } from "./LoadoutScreen";
import { MapScreen } from "./MapScreen";
import { NewGameScreen } from "./NewGameScreen";
import { PanelScreen } from "./PanelScreen";
import { PetScreen } from "./PetScreen";
import { PlayScreen } from "./PlayScreen";
import { StableScreen } from "./StableScreen";
import { TesterScreen } from "./TesterScreen";
import { TitleScreen } from "./TitleScreen";
import { TrainingScreen } from "./TrainingScreen";
import { UpgradeScreen } from "./UpgradeScreen";

export interface ScreenDef {
  component: ComponentType;
  chrome: "bare" | "game";
}

export const SCREENS: { readonly [K in ScreenId]: ScreenDef } = {
  title: { component: TitleScreen, chrome: "bare" },
  newGame: { component: NewGameScreen, chrome: "bare" },
  play: { component: PlayScreen, chrome: "game" },
  map: { component: MapScreen, chrome: "game" },
  character: { component: CharacterScreen, chrome: "game" },
  bag: { component: BagScreen, chrome: "game" },
  panel: { component: PanelScreen, chrome: "game" },
  upgrade: { component: UpgradeScreen, chrome: "game" },
  tester: { component: TesterScreen, chrome: "game" },
  loadout: { component: LoadoutScreen, chrome: "game" },
  bestiary: { component: BestiaryScreen, chrome: "game" },
  breakthrough: { component: BreakthroughScreen, chrome: "game" },
  pet: { component: PetScreen, chrome: "game" },
  stable: { component: StableScreen, chrome: "game" },
  training: { component: TrainingScreen, chrome: "game" },
  ladder: { component: LadderScreen, chrome: "game" },
  boards: { component: BoardsScreen, chrome: "game" },
  chat: { component: ChatScreen, chrome: "game" },
  central: { component: CentralMarketScreen, chrome: "game" },
  auction: { component: AuctionScreen, chrome: "game" },
  // The fight fills the column by itself: no status bar, no menu, no way out but its end.
  battle: { component: BattleScreen, chrome: "bare" },
};
