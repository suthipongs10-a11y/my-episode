// The screens' one source of truth. It does three things and has no game rule:
//   1. holds the current GameState and passes every action to the engine's step()
//   2. keeps the last thing to tell the player: what an action did, or why not
//   3. saves after every successful action, and reads the save at start-up
//
// A factory, so a test can hand it an in-memory save slot and a fixed seed.
// The real instance is made in ./instance.ts.
import { createStore } from "zustand/vanilla";
import type { gameData } from "../../data";
import {
  type Action,
  type BrewSize,
  type BreakthroughView,
  breakthroughView,
  eventView,
  type EventView,
  type Fire,
  fightView,
  type FightView,
  type GameState,
  type LoadErrorCode,
  loadGame,
  newGame,
  type PanelId,
  type Protagonist,
  type Reason,
  replay,
  serializeGame,
  step,
  type StepEvent,
} from "../../engine";
import type { SaveStore } from "../../platform/saveStore";
import { SECT_UI, TOURNAMENT_UI } from "../text/phase4";
import { ENDED_LINE, HUNT_TITLE, narrate, OPENING_LINE, reasonSentence, RESUME_LINE } from "../text/thai";
import { readSceneSpeed } from "../scene/pace";
import { sceneKindOf } from "../scene/plan";
import { type DaySummary, summarizeDay } from "./daySummary";
import { buildReport, type FightReport } from "./fightReport";

/** Every screen. Adding one: add its id here, then an entry in screens/registry.tsx. */
export type ScreenId =
  | "title"
  | "newGame"
  | "play"
  | "map"
  | "character"
  | "bag"
  | "panel"
  | "upgrade"
  | "tester"
  | "loadout"
  | "bestiary"
  | "breakthrough"
  /** P4-04: the companion beast's page. */
  | "pet"
  /** P4-08: training the core stats. */
  | "training"
  /** Drawn whenever a fight is on (App.tsx), whatever screen the store names. */
  | "battle";

/** What the narration box shows. info: a scene-setting line, ok: what happened, warn: why not. */
export interface Narration {
  tone: "info" | "ok" | "warn";
  lines: string[];
}

/** What the save slot held when the game opened. */
export type SaveSlot =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "ready"; state: GameState }
  /** There is text in the slot that cannot be loaded. It is kept until the player starts over. */
  | { status: "unreadable"; problem: LoadErrorCode | "read_failed" };

export interface OpenPanel {
  id: PanelId;
  title: string;
}

export type StartResult = "started" | "needs_confirm" | "not_ready";

/**
 * One fight command, as the battle screen plays it back: the state it was given
 * in, and what happened, in order. The state in the store is already the final
 * one; the screen draws `before` and walks through `events` until it is done.
 */
export interface StepRecord {
  seq: number;
  before: GameState;
  events: StepEvent[];
}

/** The sheet at the end of a fight, with what the stage looked like just before it ended. */
export interface EndedFight {
  report: FightReport;
  /** The fight screen as it was for the last command; null for a streak, which has no stage. */
  stage: FightView | null;
}

/**
 * A choice just made in an event (P3-03): the event as it was drawn, the states
 * either side of the choice and everything the engine reported. The state in the
 * store is already the final one; the event screen tells the outcome from this
 * record, beat by beat, and clears it when the player goes on.
 */
export interface EventStep {
  seq: number;
  view: EventView;
  choice: number;
  before: GameState;
  after: GameState;
  events: StepEvent[];
}

/** One breakthrough attempt, as the breakthrough screen tells it (P3-03). */
export interface BreakthroughStep {
  seq: number;
  /** The planning view as it was when the attempt began; null only if the realm is unknown. */
  view: BreakthroughView | null;
  before: GameState;
  after: GameState;
  events: StepEvent[];
}

/** What was chosen at the furnace; kept so "brew again" and the furnace itself start from it. */
export interface BrewPick {
  recipe: string;
  fire: Fire;
  size: BrewSize;
  choice: string | null;
}

/** One brew, as the furnace tells it (P4-04): the pick, the states either side and everything the engine reported. */
export interface BrewStep {
  seq: number;
  pick: BrewPick;
  before: GameState;
  after: GameState;
  events: StepEvent[];
}

/**
 * The first two stages of the entrance exam (qi and wit) are decided by the
 * action that starts it; the body stage is a fight. The exam screen tells the two
 * before the fight is shown (P4-04). The fight itself is on `game.fight`.
 */
export interface ExamIntro {
  seq: number;
  events: StepEvent[];
}

/**
 * The scene told after an action that takes time (P4-07). The state in the store is
 * already the final one and already saved; the scene only shows it being done, and
 * clears itself when it ends or is tapped. A page reloaded in the middle of one
 * finds the action done once and no scene.
 */
export interface SceneStep {
  seq: number;
  action: Action;
  before: GameState;
  after: GameState;
}

/** One feeding of the companion beast, as its page tells it (P4-04). */
export interface PetBeat {
  seq: number;
  before: GameState;
  after: GameState;
  events: StepEvent[];
}

/** Where the breakthrough screen was opened: the house, or the sect's training room (P4-04). */
export type BreakthroughWhere = "home" | "sect";

/** A short notice that knowledge of an opponent went up outside a fight (news bought, hunter's notes read). */
export interface KnowledgeToast {
  /** Changes with every notice, so the screen restarts its timer. */
  seq: number;
  items: { monster: string; level: number }[];
}

const SECT_TITLE = SECT_UI.title;

/** Actions that begin a fight the player plays. */
const FIGHT_STARTERS: readonly string[] = ["hunt", "challenge", "tester_start_fight"];

export interface GameStoreState {
  slot: SaveSlot;
  game: GameState | null;
  screen: ScreenId;
  /** The screen shown before this one, so a screen opened from two places can go back to where it was opened. */
  previous: ScreenId;
  panel: OpenPanel | null;
  narration: Narration | null;
  /** The last save attempt failed; the game goes on in memory. */
  saveFailed: boolean;
  /** The new-day sheet, while it is up. Set by going to sleep, cleared by any touch on it. */
  daySheet: DaySummary | null;
  /** The page was opened with ?dev=1: the tester's panel and its actions exist. */
  dev: boolean;
  /** Counts the fights begun; the battle screen starts afresh for each. */
  fightNo: number;
  /** Every event of the fight in progress (or just ended), for its log and its sheet. */
  fightEvents: StepEvent[];
  /** The last fight command, while the screen is still playing it. null once it is done. */
  lastStep: StepRecord | null;
  /** A fight that has ended and whose sheet is up. */
  ended: EndedFight | null;
  /** The opponent whose bestiary page is open; null shows the list. */
  bestiaryMonster: string | null;
  /** Where "back" goes from an open page: to the list it was opened from, or to the screen before the bestiary. */
  bestiaryBack: "list" | "previous";
  toast: KnowledgeToast | null;
  /** The choice just made in an event, while its outcome is being told (P3-03). */
  eventStep: EventStep | null;
  /** The breakthrough just tried, while its result is being told (P3-03). */
  breakthroughStep: BreakthroughStep | null;
  /** The brew just made, while the furnace is telling it (P4-04). */
  brewStep: BrewStep | null;
  /** What was last chosen at the furnace in this visit. */
  lastBrew: BrewPick | null;
  /** The exam's first two stages, waiting to be told before its fight is shown. */
  examIntro: ExamIntro | null;
  /** The feeding just done, while the beast's page tells it. */
  petBeat: PetBeat | null;
  /** Which breakthrough the breakthrough screen is for. */
  breakthroughWhere: BreakthroughWhere;
  /** The scene being told, if any (P4-07). */
  scene: SceneStep | null;
  /** A told outcome is still playing: the top bar shows the numbers from before it, so it spoils nothing. */
  tellingOutcome: boolean;

  /** Reads the save slot. Safe to call twice. */
  boot(): Promise<void>;
  /**
   * Starts a new game. When the slot holds anything (even something unreadable)
   * nothing changes until the call is repeated with `overwrite` true.
   */
  startNew(protagonist: Protagonist, overwrite?: boolean): Promise<StartResult>;
  /** Plays on from the loaded save. */
  continueGame(): void;
  /** Does an engine action. Returns whether it succeeded; either way the narration says what happened. */
  perform(action: Action): boolean;
  /** Tells the player why something cannot be done, without asking the engine to do it. */
  refuse(reason: Reason): void;
  go(screen: ScreenId): void;
  /** Opens the bestiary page of one opponent, from the list or from any other screen. */
  openMonster(id: string): void;
  /** Leaves an open bestiary page: back to the list, or to the screen it was opened from. */
  closeMonster(): void;
  dismissToast(): void;
  /** The outcome of an event has been read: the next event, the fight or the game goes on. */
  finishEvent(): void;
  /** The screen that tells an outcome says whether it is still playing. */
  setTelling(on: boolean): void;
  /** The result of a breakthrough has been read. */
  finishBreakthrough(): void;
  /** Opens the breakthrough screen for the house or the sect's training room. */
  openBreakthrough(where: BreakthroughWhere): void;
  /** The brew has been read: back to the furnace. */
  finishBrew(): void;
  /** The exam's first two stages have been read: its fight is shown. */
  finishExamIntro(): void;
  /** The scene has run its course, or was tapped. */
  finishScene(): void;
  /** The beast's reaction to the last feeding has been seen. */
  finishPetBeat(): void;
  dismissDaySheet(): void;
  /** The battle screen has finished (or skipped) playing the last command. */
  finishStep(seq: number): void;
  /** Closes the sheet of a finished fight and goes to the hunting screen (in the forest) or the main screen. */
  closeEnded(): void;
  /** Tester only. Empties the save slot and goes back to the title. Not a game action. */
  eraseSave(): Promise<void>;
  openPanel(panel: OpenPanel): void;
  /** Resolves when every save so far has been written (or has failed). */
  whenSaved(): Promise<void>;
}

export interface GameStoreDeps {
  data: typeof gameData;
  saves: SaveStore;
  /** A seed for a new game. The screens make it, the engine only takes it. */
  newSeed: () => number;
  /** ?dev=1 was in the address. Without it the tester's panel and actions are refused. */
  dev?: boolean;
}

/** What a new game, a loaded one and an erased one all start with: no fight told so far. */
const FRESH_FIGHT = {
  fightNo: 0,
  fightEvents: [] as StepEvent[],
  lastStep: null,
  ended: null,
  bestiaryMonster: null,
  bestiaryBack: "list" as const,
  toast: null,
  eventStep: null,
  breakthroughStep: null,
  tellingOutcome: false,
  brewStep: null,
  examIntro: null,
  petBeat: null,
  scene: null,
} as const;

/**
 * What the last choice of an event told, for a game opened again right after it
 * (P3-09). The save keeps the state, not the words, so the engine is asked
 * again: the log without its last entry replays to the moment before the
 * choice, and doing that choice again gives the same events. [] when the last
 * thing the player did was not a choice, or anything fails.
 */
function recallOutcome(game: GameState, data: typeof gameData): string[] {
  const last = game.log[game.log.length - 1] as Action | undefined;
  if (!last || last.type !== "choose") return [];
  try {
    const before = replay(data, game.origin, game.log.slice(0, -1));
    if (!before.ok) return [];
    const r = step(before.state, data, last);
    return r.ok ? narrate(last, r.events, { data }) : [];
  } catch {
    return [];
  }
}

export function createGameStore(deps: GameStoreDeps) {
  const ctx = { data: deps.data };
  let chain: Promise<void> = Promise.resolve();
  let booting: Promise<void> | null = null;
  let sceneSeq = 0;

  return createStore<GameStoreState>()((set, get) => {
    // Saves run one after another, in the order the actions happened.
    const persist = (state: GameState): Promise<void> => {
      const text = serializeGame(state);
      chain = chain
        .then(() => deps.saves.save(text))
        .then(
          () => {
            if (get().saveFailed) set({ saveFailed: false });
          },
          () => set({ saveFailed: true }),
        );
      return chain;
    };

    const readSlot = async (): Promise<SaveSlot> => {
      let text: string | null;
      try {
        text = await deps.saves.load();
      } catch {
        return { status: "unreadable", problem: "read_failed" };
      }
      if (text === null) return { status: "empty" };
      const loaded = loadGame(text);
      return loaded.ok
        ? { status: "ready", state: loaded.state }
        : { status: "unreadable", problem: loaded.error.code };
    };

    return {
      slot: { status: "loading" },
      game: null,
      screen: "title",
      previous: "play",
      panel: null,
      narration: null,
      saveFailed: false,
      daySheet: null,
      dev: deps.dev === true,
      fightNo: 0,
      fightEvents: [],
      lastStep: null,
      ended: null,
      bestiaryMonster: null,
      bestiaryBack: "list",
      toast: null,
      eventStep: null,
      breakthroughStep: null,
      brewStep: null,
      lastBrew: null,
      examIntro: null,
      petBeat: null,
      breakthroughWhere: "home",
      tellingOutcome: false,
      scene: null,

      boot() {
        booting ??= readSlot().then((slot) => set({ slot }));
        return booting;
      },

      async startNew(protagonist, overwrite = false) {
        const { slot } = get();
        if (slot.status === "loading") return "not_ready";
        if (slot.status !== "empty" && !overwrite) return "needs_confirm";
        const game = newGame(deps.data, { seed: deps.newSeed(), protagonist });
        set({
          game,
          slot: { status: "ready", state: game },
          screen: "play",
          panel: null,
          daySheet: null,
          ...FRESH_FIGHT,
          narration: { tone: "info", lines: [OPENING_LINE] },
        });
        await persist(game);
        return "started";
      },

      continueGame() {
        const { slot } = get();
        if (slot.status !== "ready") return;
        set({
          game: slot.state,
          screen: "play",
          panel: null,
          daySheet: null,
          ...FRESH_FIGHT,
          narration: { tone: "info", lines: [RESUME_LINE, ...recallOutcome(slot.state, deps.data)] },
          // P4-04: a tournament waiting between two rounds is where the game opens again.
          ...(slot.state.fight === null && slot.state.sect.tournament !== null && !slot.state.sect.tournament.fighting
            ? { screen: "panel" as const, panel: { id: "tournament" as const, title: TOURNAMENT_UI.title } }
            : {}),
        });
      },

      perform(action) {
        const { game, dev } = get();
        if (!game) return false;
        if (action.type.startsWith("tester_") && !dev) return false;
        const result = step(game, deps.data, action);
        if (!result.ok) {
          set({ narration: { tone: "warn", lines: [reasonSentence(result.reason, ctx)] } });
          return false;
        }
        const next = result.state;
        const patch: Partial<GameStoreState> = {
          game: next,
          // Going to sleep opens the new-day sheet; the tester's day skip does not.
          ...(action.type === "sleep" ? { daySheet: summarizeDay(game, next, deps.data) } : {}),
        };
        if (action.type === "fight") {
          // The battle screen tells the fight itself, beat by beat; the narration box is not the place.
          const events = [...get().fightEvents, ...result.events];
          patch.fightEvents = events;
          patch.lastStep = { seq: (get().lastStep?.seq ?? 0) + 1, before: game, events: result.events };
          if (next.fight === null) {
            const report = buildReport(events);
            const before = fightView(game, deps.data);
            if (report) patch.ended = { report, stage: before };
          }
        } else if (action.type === "hunt_streak") {
          const report = buildReport(result.events);
          patch.fightNo = get().fightNo + 1;
          patch.fightEvents = [];
          patch.lastStep = null;
          patch.ended = report ? { report, stage: null } : null;
          patch.narration = { tone: "ok", lines: narrate(action, result.events, ctx) };
        } else if (FIGHT_STARTERS.includes(action.type) || (game.fight === null && next.fight !== null)) {
          // A fight can also begin from an event's outcome (P3-01).
          patch.fightNo = get().fightNo + 1;
          patch.fightEvents = result.events;
          patch.lastStep = null;
          patch.ended = null;
          patch.narration = { tone: "ok", lines: narrate(action, result.events, ctx) };
          // P4-04: the entrance exam tells its first two stages before its fight.
          if (action.type === "sect_exam") patch.examIntro = { seq: (get().examIntro?.seq ?? 0) + 1, events: result.events };
        } else {
          patch.narration = { tone: "ok", lines: narrate(action, result.events, ctx) };
          if (action.type === "buy_news" || action.type === "use_hunter_notes") {
            const items = result.events.flatMap((e) => (e.type === "knowledge" ? [{ monster: e.monster, level: e.level }] : []));
            if (items.length > 0) patch.toast = { seq: (get().toast?.seq ?? 0) + 1, items };
          }
        }
        if (action.type === "choose") {
          const view = eventView(game, deps.data);
          if (view) {
            patch.eventStep = {
              seq: (get().eventStep?.seq ?? 0) + 1,
              view,
              choice: action.choice,
              before: game,
              after: next,
              events: result.events,
            };
          }
        } else if (action.type === "breakthrough" || action.type === "sect_breakthrough") {
          patch.breakthroughStep = {
            seq: (get().breakthroughStep?.seq ?? 0) + 1,
            view: breakthroughView(game, deps.data, action.type === "sect_breakthrough" ? "sect" : "home"),
            before: game,
            after: next,
            events: result.events,
          };
        } else if (action.type === "brew") {
          const pick: BrewPick = { recipe: action.recipe, fire: action.fire, size: action.size, choice: action.choice };
          patch.lastBrew = pick;
          patch.brewStep = { seq: (get().brewStep?.seq ?? 0) + 1, pick, before: game, after: next, events: result.events };
        } else if (action.type === "feed_pet") {
          patch.petBeat = { seq: (get().petBeat?.seq ?? 0) + 1, before: game, after: next, events: result.events };
        }
        // P4-07: an action that takes time gets a scene, unless the player turned scenes off.
        if (sceneKindOf(action) !== null && readSceneSpeed() !== "off") {
          sceneSeq += 1;
          patch.scene = { seq: sceneSeq, action, before: game, after: next };
        }
        set(patch);
        void persist(next);
        return true;
      },

      refuse(reason) {
        set({ narration: { tone: "warn", lines: [reasonSentence(reason, ctx)] } });
      },

      go(screen) {
        if (screen === "tester" && !get().dev) return;
        const current = get().screen;
        set({
          screen,
          previous: current === screen ? get().previous : current,
          // The breakthrough opened by a plain go() is the house's; the sect's room opens it with openBreakthrough().
          ...(screen === "breakthrough" ? { breakthroughWhere: "home" as const } : {}),
          // Going to the bestiary by its menu button always shows the list.
          ...(screen === "bestiary" ? { bestiaryMonster: null, bestiaryBack: "list" as const } : {}),
        });
      },

      openMonster(id) {
        const current = get().screen;
        const fromList = current === "bestiary";
        set({
          screen: "bestiary",
          previous: fromList ? get().previous : current,
          bestiaryMonster: id,
          bestiaryBack: fromList ? "list" : "previous",
        });
      },

      closeMonster() {
        const { bestiaryBack, previous } = get();
        if (bestiaryBack === "list") set({ bestiaryMonster: null });
        else set({ bestiaryMonster: null, bestiaryBack: "list", screen: previous === "bestiary" ? "play" : previous });
      },

      dismissToast() {
        set({ toast: null });
      },

      finishEvent() {
        set({ eventStep: null, tellingOutcome: false });
      },

      finishBreakthrough() {
        set({ breakthroughStep: null, tellingOutcome: false });
      },

      openBreakthrough(where) {
        const current = get().screen;
        set({ breakthroughWhere: where, screen: "breakthrough", previous: current === "breakthrough" ? get().previous : current });
      },

      finishBrew() {
        set({ brewStep: null, tellingOutcome: false });
      },

      finishScene() {
        if (get().scene !== null) set({ scene: null });
      },

      finishExamIntro() {
        set({ examIntro: null, tellingOutcome: false });
      },

      finishPetBeat() {
        set({ petBeat: null });
      },

      setTelling(on) {
        if (get().tellingOutcome !== on) set({ tellingOutcome: on });
      },

      dismissDaySheet() {
        set({ daySheet: null });
      },

      finishStep(seq) {
        if (get().lastStep?.seq === seq) set({ lastStep: null });
      },

      closeEnded() {
        const { ended, game } = get();
        if (!ended) return;
        const inForest = game?.location === "forest" && ended.report.kind !== "lost";
        // P4-04: the exam and the tournament go back to the sect's own pages, whatever the result.
        const back: Partial<GameStoreState> = ended.report.exam
          ? { screen: "panel", panel: { id: "sect_exam", title: SECT_TITLE } }
          : ended.report.tournament
            ? { screen: "panel", panel: { id: "tournament", title: TOURNAMENT_UI.title } }
            : inForest
              ? { screen: "panel", panel: { id: "hunt", title: HUNT_TITLE } }
              : { screen: "play" };
        set({
          ended: null,
          fightEvents: [],
          lastStep: null,
          narration: { tone: "info", lines: [ENDED_LINE[ended.report.kind]] },
          ...back,
        });
      },

      async eraseSave() {
        if (!get().dev) return;
        await chain;
        await deps.saves.remove();
        set({
          game: null,
          slot: { status: "empty" },
          screen: "title",
          panel: null,
          narration: null,
          daySheet: null,
          ...FRESH_FIGHT,
        });
      },

      openPanel(panel) {
        set({ screen: "panel", previous: get().screen === "panel" ? get().previous : get().screen, panel });
      },

      whenSaved: () => chain,
    };
  });
}

export type GameStore = ReturnType<typeof createGameStore>;
