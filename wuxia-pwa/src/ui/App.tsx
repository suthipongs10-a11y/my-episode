import { useEffect } from "react";
import { BottomNav } from "./components/BottomNav";
import { DaySheet } from "./components/DaySheet";
import { KnowledgeToast } from "./components/KnowledgeToast";
import { StatusBar } from "./components/StatusBar";
import { EndSheet } from "./battle/EndSheet";
import { EventScreen } from "./screens/EventScreen";
import { SCREENS } from "./screens/registry";
import { gameActions, useGame } from "./store/useGame";

// Reads the save once, then draws the screen the store names. The game shell
// (status bar on top, menu below, only the middle scrolls) wraps every screen
// that needs the game; the others fill the column themselves.
export function App() {
  const screen = useGame((s) => s.screen);
  const hasGame = useGame((s) => s.game !== null);
  // A fight holds the whole game: whatever screen the store names, the fight is what is drawn.
  // Its sheet stays on the same screen until it is closed. A streak has no stage; its sheet opens over the hunt.
  const inFight = useGame((s) => s.game?.fight != null || (s.ended !== null && s.ended.stage !== null));
  const streakSheet = useGame((s) => s.ended !== null && s.ended.stage === null);
  const fightNo = useGame((s) => s.fightNo);
  // An event waiting for a choice holds the game the same way (P3-01; an interim screen until P3-03).
  const inEvent = useGame((s) => s.game !== null && s.game.fight === null && s.game.pendingEvent !== null);

  useEffect(() => {
    void gameActions().boot();
  }, []);

  const def = SCREENS[hasGame ? (inFight ? "battle" : screen) : screen === "newGame" ? "newGame" : "title"];
  const Screen = def.component;

  if (def.chrome === "bare") {
    return (
      <div className="app">
        <div className="app-main" key={inFight ? `battle-${fightNo}` : screen}>
          <Screen />
        </div>
      </div>
    );
  }
  return (
    <div className="app">
      <StatusBar />
      <div className="app-main" key={inEvent ? "event" : screen}>
        {inEvent ? <EventScreen /> : <Screen />}
      </div>
      <BottomNav />
      <DaySheet />
      <KnowledgeToast />
      {streakSheet ? <EndSheet /> : null}
    </div>
  );
}
