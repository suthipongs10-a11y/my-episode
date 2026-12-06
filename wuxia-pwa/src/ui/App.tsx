import { useEffect } from "react";
import { BottomNav } from "./components/BottomNav";
import { DaySheet } from "./components/DaySheet";
import { KnowledgeToast } from "./components/KnowledgeToast";
import { StatusBar } from "./components/StatusBar";
import { InboxSheet } from "./arena/Inbox";
import { FeedSheet, FeedTicker } from "./feed/FeedTicker";
import { chatStore, feedStore } from "./store/instance";
import { DuelScreen } from "./screens/DuelScreen";
import { EndSheet } from "./battle/EndSheet";
import { SceneScreen } from "./scene/SceneScreen";
import { OnlineNotice } from "./online/OnlineNotice";
import { BirthScreen } from "./screens/BirthScreen";
import { EventScreen } from "./screens/EventScreen";
import { ExamIntroScreen } from "./screens/ExamIntroScreen";
import { SCREENS } from "./screens/registry";
import { ArrivalHost, HatchReveal } from "./stable/overlays";
import { arenaActions, useArena } from "./store/useArena";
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
  // An event waiting for a choice holds the game the same way (P3-03).
  const eventStep = useGame((s) => s.eventStep);
  const pendingEvent = useGame((s) => (s.game !== null && s.game.fight === null ? s.game.pendingEvent : null));
  // An event holds the game while it waits for a choice, and while the outcome of the choice is being told,
  // even when that outcome began a fight: the fight's screen comes after "go on". After a fight ends, its
  // sheet is seen first (the fight branch below), then the event.
  const inEvent = hasGame && (eventStep !== null || pendingEvent !== null);
  // P4-07: a scene told after an action that takes time comes before anything the action led to.
  const inScene = useGame((s) => s.scene !== null);
  const eventKey = `event-${eventStep?.seq ?? 0}-${pendingEvent?.id ?? ""}`;
  // The entrance exam tells its first two stages before the fight of the third is shown (P4-04).
  // ON-08: an egg that hatched is shown over whatever screen the night ended on.
  const hatching = useGame((s) => s.hatch !== null);
  const daySheetOpen = useGame((s) => s.daySheet !== null);
  const examIntro = useGame((s) => s.examIntro !== null && s.game?.fight != null);

  // An online action is on its way (or unanswered): the screen under it is held still.
  // ON-02: the birth city of a life just begun, told once before anything else.
  const birth = useGame((s) => s.birthReveal);
  const waiting = useGame((s) => s.busy || s.netIssue !== null);
  const appClass = waiting ? "app is-waiting" : "app";

  useEffect(() => {
    void gameActions().boot();
  }, []);

  // ON-03: in the online world, a duel left half-played is picked up and the inbox is read once on entering.
  const inWorld = useGame((s) => s.mode === "online" && s.game !== null);
  const inDuel = useArena((s) => s.duel !== null);
  useEffect(() => {
    if (inWorld) void arenaActions().enter();
    else arenaActions().reset();
    // ON-04: the announcements and the chat belong to the online world only.
    if (!inWorld) {
      feedStore.getState().reset();
      chatStore.getState().reset();
    }
  }, [inWorld]);

  const def = SCREENS[hasGame ? (inFight ? "battle" : screen) : screen === "newGame" ? "newGame" : "title"];
  const Screen = def.component;

  // A duel holds the whole game as a fight does: the board is the server's, the way out is its end.
  if (inDuel && hasGame) {
    return (
      <div className={appClass}>
        <div className="app-main" key="duel">
          <DuelScreen />
        </div>
        <OnlineNotice />
      </div>
    );
  }
  if (birth && hasGame) {
    return (
      <div className={appClass}>
        <div className="app-main" key="birth">
          <BirthScreen />
        </div>
        <OnlineNotice />
      </div>
    );
  }
  if (inScene && hasGame) {
    return (
      <div className={appClass}>
        <StatusBar />
        <SceneScreen />
        <OnlineNotice />
      </div>
    );
  }
  if (examIntro) {
    return (
      <div className={appClass}>
        <StatusBar />
        <div className="app-main" key="exam-intro">
          <ExamIntroScreen />
        </div>
        <DaySheet />
        <OnlineNotice />
      </div>
    );
  }
  if (def.chrome === "bare" && !(inEvent && eventStep !== null)) {
    return (
      <div className={appClass}>
        <div className="app-main" key={inFight ? `battle-${fightNo}` : screen}>
          <Screen />
        </div>
        <OnlineNotice />
      </div>
    );
  }
  return (
    <div className={appClass}>
      <StatusBar />
      <FeedTicker />
      {inEvent ? null : <ArrivalHost sheetAllowed={!hatching && !daySheetOpen} />}
      <div className="app-main" key={inEvent ? eventKey : screen}>
        {inEvent ? <EventScreen /> : <Screen />}
      </div>
      {inEvent ? null : <BottomNav />}
      <DaySheet />
      {hatching && !daySheetOpen && !inEvent ? <HatchReveal /> : null}
      <KnowledgeToast />
      {streakSheet ? <EndSheet /> : null}
      <InboxSheet />
      <FeedSheet />
      <OnlineNotice />
    </div>
  );
}
