import { useEffect } from "react";
import { BottomNav } from "./components/BottomNav";
import { DaySheet } from "./components/DaySheet";
import { StatusBar } from "./components/StatusBar";
import { SCREENS } from "./screens/registry";
import { gameActions, useGame } from "./store/useGame";

// Reads the save once, then draws the screen the store names. The game shell
// (status bar on top, menu below, only the middle scrolls) wraps every screen
// that needs the game; the others fill the column themselves.
export function App() {
  const screen = useGame((s) => s.screen);
  const hasGame = useGame((s) => s.game !== null);

  useEffect(() => {
    void gameActions().boot();
  }, []);

  const def = SCREENS[hasGame ? screen : screen === "newGame" ? "newGame" : "title"];
  const Screen = def.component;

  if (def.chrome === "bare") {
    return (
      <div className="app">
        <div className="app-main" key={screen}>
          <Screen />
        </div>
      </div>
    );
  }
  return (
    <div className="app">
      <StatusBar />
      <div className="app-main" key={screen}>
        <Screen />
      </div>
      <BottomNav />
      <DaySheet />
    </div>
  );
}
