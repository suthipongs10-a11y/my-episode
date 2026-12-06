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
  worldWords,
} from "../../engine";
import type { SaveStore } from "../../platform/saveStore";
import { SECT_UI, TOURNAMENT_UI } from "../text/phase4";
import { ONLINE_TEXT } from "../text/online";
import { P } from "../world/places";
import { ENDED_LINE, HUNT_TITLE, narrate, OPENING_LINE, reasonSentence, RESUME_LINE } from "../text/thai";
import { readSceneSpeed } from "../scene/pace";
import { sceneKindOf } from "../scene/plan";
import { type DaySummary, summarizeDay, summarizeSpan } from "./daySummary";
import { buildReport, type FightReport } from "./fightReport";
import type { OnlineApi, Problem } from "./online";
import { localTransport, type Outcome, onlineTransport, type Transport } from "./transport";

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
  /** ON-08: the stable of beasts. */
  | "stable"
  /** P4-08: training the core stats. */
  | "training"
  /** ON-03: a sect's ladder, and the hall of boards. */
  | "ladder"
  | "boards"
  /** ON-04: the realm's chat. */
  | "chat"
  /** ON-07c: the central market and the auction house. */
  | "central"
  | "auction"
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
  /** null while the server has not answered yet (online): the scene holds its opening picture until it does. */
  after: GameState | null;
  /** Online only: the n-th action of this visit, standing in for the log length the scene alternates by. */
  turn: number | null;
}

/** Where the online entry stands. */
export type OnlineEntry =
  | { status: "off" }
  | { status: "connecting" }
  | { status: "unavailable"; problem: Problem }
  /** The account is open and has no life yet: the new-game screen asks for a name. */
  | { status: "need_life" }
  | { status: "in_game" };

/** The account this device holds, as far as it is known. */
export interface AccountInfo {
  accountId: string | null;
  name: string | null;
}

/** An online action that got no answer. Nothing is sent again until the player says so. */
export interface NetIssue {
  kind: "network" | "server" | "auth";
  action: Action;
}

/** Why a new online life was not begun. */
export type OnlineStartResult = "started" | Problem | "bad_name";

/** One feeding of the companion beast, as its page tells it (P4-04). */
export interface PetBeat {
  seq: number;
  before: GameState;
  after: GameState;
  events: StepEvent[];
}

/** ON-08: an egg that hatched, told once as a reveal; `fate` is what became of the newborn. */
export interface HatchBeat {
  seq: number;
  egg: string;
  pet: string;
  fate: "joined" | "stabled" | "waiting";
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
  /** ON-08: the hatching waiting to be shown. */
  hatch: HatchBeat | null;
  /** Which breakthrough the breakthrough screen is for. */
  breakthroughWhere: BreakthroughWhere;
  /** The scene being told, if any (P4-07). */
  scene: SceneStep | null;
  /** ON-02: a life has just begun, and its birth-city scene is waiting to be seen once. */
  birthReveal: boolean;
  /** A told outcome is still playing: the top bar shows the numbers from before it, so it spoils nothing. */
  tellingOutcome: boolean;
  /** Which transport runs the game now: this device's engine, or the server. */
  mode: "local" | "online";
  /** This build can reach a server at all. */
  canOnline: boolean;
  online: OnlineEntry;
  /** The account this device holds a token for; null when it has none. */
  account: AccountInfo | null;
  /** An online action is on its way: every button is locked until the answer comes. */
  busy: boolean;
  netIssue: NetIssue | null;

  /** Reads the save slot. Safe to call twice. */
  boot(): Promise<void>;
  /**
   * Starts a new game. When the slot holds anything (even something unreadable)
   * nothing changes until the call is repeated with `overwrite` true.
   */
  startNew(protagonist: Protagonist, overwrite?: boolean): Promise<StartResult>;
  /** Plays on from the loaded save. */
  continueGame(): void;
  /** Opens the online account and its life (or asks for a new one). Safe to call again to retry. */
  enterOnline(): Promise<void>;
  /** Begins an online life. The server draws the seed. */
  startOnline(protagonist: Protagonist, name: string): Promise<OnlineStartResult>;
  /** The birth-city scene has been seen: on to the village. */
  dismissBirth(): void;
  /** Leaves the online world for the title. Nothing is lost on either side. */
  leaveOnline(): void;
  /** Gives up this device's token and opens a fresh account. */
  newAccount(): Promise<void>;
  /** The single-player game: the save if there is one, else the new-game screen. */
  playLocal(): void;
  /** Sends the action that got no answer once more. */
  retryAction(): void;
  /** Lets the unanswered action go. */
  dismissIssue(): void;
  /** The account's token, for the player to keep. null when this device holds none. */
  recoveryCode(): string | null;
  /** ON-07c: the revision of the online life as last heard; null when not playing online. */
  onlineRev(): number | null;
  /** ON-07c: a side route (market, mailbox) changed the run: take its state and rev as the game. */
  adoptOnline(rev: number, state: GameState): void;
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
  /** ON-08: the hatching has been seen. */
  finishHatch(): void;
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
  /** The server's side. Without it the game is single-player only. */
  online?: OnlineApi;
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
  hatch: null,
  scene: null,
  // ON-02: the birth-city scene belongs to a life just begun; nothing else shows it.
  birthReveal: false,
} as const;

/** The single-player side of the mode fields: what a local game starts with. */
const LOCAL_MODE = { mode: "local", online: { status: "off" }, busy: false, netIssue: null } as const;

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
    return r.ok ? narrate(last, r.events, { data, world: worldWords(game, data) }) : [];
  } catch {
    return [];
  }
}

export function createGameStore(deps: GameStoreDeps) {
  const ctx = { data: deps.data };
  const api = deps.online ?? null;
  const localT: Transport = localTransport(deps.data);
  const onlineT = api ? onlineTransport(api) : null;
  /** Bumped whenever the game changes hands (local, online, left); an answer from before is dropped. */
  let epoch = 0;
  /** Online: the n-th action of this visit. */
  let turn = 0;
  /** Online: the state the current day began with, for the new-day sheet (the server keeps no log to replay). */
  let dayStart: GameState | null = null;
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

    /**
     * Takes what a transport answered and makes it the game: the one place a result
     * is told, for both transports. Returns whether the action was done.
     */
    const applyOutcome = (action: Action, game: GameState, out: Outcome, online: boolean): boolean => {
      if (out.kind === "refused") {
        set({ ...(online ? { scene: null } : {}), narration: { tone: "warn", lines: [reasonSentence(out.reason, ctx)] } });
        return false;
      }
      if (out.kind !== "done") return false;
      const result = out;
      {
        const next = result.state;
        const patch: Partial<GameStoreState> = {
          game: next,
          // Going to sleep opens the new-day sheet; the tester's day skip does not.
          ...(action.type === "sleep" ? { daySheet: online ? summarizeSpan(dayStart, game, next) : summarizeDay(game, next, deps.data) } : {}),
        };
        if (online && action.type === "sleep") dayStart = next;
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
          patch.narration = { tone: "ok", lines: narrate(action, result.events, { ...ctx, world: worldWords(game, deps.data) }) };
        } else if (FIGHT_STARTERS.includes(action.type) || (game.fight === null && next.fight !== null)) {
          // A fight can also begin from an event's outcome (P3-01).
          patch.fightNo = get().fightNo + 1;
          patch.fightEvents = result.events;
          patch.lastStep = null;
          patch.ended = null;
          patch.narration = { tone: "ok", lines: narrate(action, result.events, { ...ctx, world: worldWords(game, deps.data) }) };
          // P4-04: the entrance exam tells its first two stages before its fight.
          if (action.type === "sect_exam") patch.examIntro = { seq: (get().examIntro?.seq ?? 0) + 1, events: result.events };
        } else {
          patch.narration = { tone: "ok", lines: narrate(action, result.events, { ...ctx, world: worldWords(game, deps.data) }) };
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
        // ON-08: a hatching is told as a reveal, wherever the night's events came from.
        const hi = result.events.findIndex((e) => e.type === "egg_hatched");
        const hatched = hi >= 0 ? result.events[hi] : undefined;
        if (hatched && hatched.type === "egg_hatched") {
          const after = result.events
            .slice(hi + 1)
            .find((e) => (e.type === "pet_joined" || e.type === "pet_stabled" || e.type === "pet_waiting") && e.pet === hatched.pet);
          const fate = after?.type === "pet_joined" ? "joined" : after?.type === "pet_waiting" ? "waiting" : "stabled";
          patch.hatch = { seq: (get().hatch?.seq ?? 0) + 1, egg: hatched.egg, pet: hatched.pet, fate };
        }
        // P4-07: an action that takes time gets a scene, unless the player turned scenes off.
        if (online) {
          // The scene was opened when the action was sent; it now has its ending. One the player tapped away stays away.
          const open = get().scene;
          patch.scene = open && open.after === null ? { ...open, after: next } : null;
        } else if (sceneKindOf(action) !== null && readSceneSpeed() !== "off") {
          sceneSeq += 1;
          patch.scene = { seq: sceneSeq, action, before: game, after: next, turn: null };
        }
        set(patch);
        if (!online) void persist(next);
        return true;
      }
    };

    /** Sends one action to the server. Everything the answer changes is told when it comes. */
    const sendOnline = (t: Transport, action: Action, game: GameState, retried: boolean): boolean => {
      const mine = epoch;
      turn += 1;
      const wantScene = sceneKindOf(action) !== null && readSceneSpeed() !== "off";
      if (wantScene) sceneSeq += 1;
      set({
        busy: true,
        netIssue: null,
        scene: wantScene ? { seq: sceneSeq, action, before: game, after: null, turn } : null,
      });
      void Promise.resolve(t.send(game, action)).then((out) => {
        if (mine !== epoch) return;
        set({ busy: false });
        if (out.kind === "failed") {
          set({ scene: null, netIssue: { kind: out.problem === "unreachable" ? "network" : out.problem === "bad_token" ? "auth" : "server", action } });
        } else if (out.kind === "stale") {
          // Somewhere else the life moved on: take the server's, and say so.
          dayStart = null;
          set({
            game: out.state,
            screen: "play",
            panel: null,
            daySheet: null,
            ...FRESH_FIGHT,
            narration: { tone: "warn", lines: [retried ? ONLINE_TEXT.elsewhereRetry : ONLINE_TEXT.elsewhere] },
          });
        } else {
          applyOutcome(action, game, out, true);
        }
      });
      return true;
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
      hatch: null,
      breakthroughWhere: "home",
      tellingOutcome: false,
      scene: null,
      birthReveal: false,
      mode: "local",
      canOnline: api !== null,
      online: { status: "off" },
      account: api?.stored() ?? null,
      busy: false,
      netIssue: null,

      boot() {
        booting ??= readSlot().then((slot) => {
          // The last visit was online and this device still holds the token: go straight back in.
          const auto = api !== null && api.stored() !== null && api.preferred();
          set(auto ? { slot, online: { status: "connecting" } } : { slot });
          if (auto) void get().enterOnline();
        });
        return booting;
      },

      async startNew(protagonist, overwrite = false) {
        const { slot } = get();
        if (slot.status === "loading") return "not_ready";
        if (slot.status !== "empty" && !overwrite) return "needs_confirm";
        const game = newGame(deps.data, { seed: deps.newSeed(), protagonist });
        epoch += 1;
        api?.setPreferred(false);
        set({
          game,
          slot: { status: "ready", state: game },
          screen: "play",
          panel: null,
          daySheet: null,
          ...FRESH_FIGHT,
          ...LOCAL_MODE,
          birthReveal: true,
          narration: { tone: "info", lines: [P(OPENING_LINE, worldWords(game, deps.data), deps.data)] },
        });
        await persist(game);
        return "started";
      },

      continueGame() {
        const { slot } = get();
        if (slot.status !== "ready") return;
        epoch += 1;
        api?.setPreferred(false);
        set({
          game: slot.state,
          screen: "play",
          panel: null,
          daySheet: null,
          ...FRESH_FIGHT,
          ...LOCAL_MODE,
          narration: { tone: "info", lines: [RESUME_LINE, ...recallOutcome(slot.state, deps.data)] },
          // P4-04: a tournament waiting between two rounds is where the game opens again.
          ...(slot.state.fight === null && slot.state.sect.tournament !== null && !slot.state.sect.tournament.fighting
            ? { screen: "panel" as const, panel: { id: "tournament" as const, title: TOURNAMENT_UI.title } }
            : {}),
        });
      },

      perform(action) {
        const { game, dev, mode, busy, netIssue } = get();
        if (!game) return false;
        if (action.type.startsWith("tester_") && (!dev || mode === "online")) return false;
        // An online action is on its way, or is waiting for the player to say what to do about it.
        if (busy || netIssue) {
          set({ narration: { tone: "warn", lines: [ONLINE_TEXT.stillWaiting] } });
          return false;
        }
        if (mode === "online" && onlineT) return sendOnline(onlineT, action, game, false);
        const out = localT.send(game, action) as Outcome;
        return applyOutcome(action, game, out, false);
      },

      async enterOnline() {
        if (!api) return;
        const mine = ++epoch;
        set({ online: { status: "connecting" } });
        const r = await api.session();
        if (mine !== epoch) return;
        if (!r.ok) {
          set({ online: { status: "unavailable", problem: r.problem } });
          return;
        }
        api.setPreferred(true);
        // The single-player game being left stays where the next "play on" will find it.
        const { mode, game: current } = get();
        const keep: Partial<GameStoreState> = mode === "local" && current ? { slot: { status: "ready", state: current } } : {};
        const base: Partial<GameStoreState> = {
          ...keep,
          mode: "online",
          account: { accountId: r.accountId, name: r.name },
          busy: false,
          netIssue: null,
          panel: null,
          daySheet: null,
          ...FRESH_FIGHT,
        };
        dayStart = null;
        if (r.game && onlineT) {
          onlineT.rev = r.game.rev;
          set({ ...base, game: r.game.state, screen: "play", online: { status: "in_game" }, narration: { tone: "info", lines: [ONLINE_TEXT.resumeOnline] } });
        } else {
          set({ ...base, game: null, screen: "newGame", online: { status: "need_life" } });
        }
      },

      async startOnline(protagonist, name) {
        if (!api || !onlineT) return "server";
        const mine = epoch;
        const r = await api.newRun(protagonist, name);
        if (mine !== epoch) return "server";
        const game = r.ok ? r.game : r.problem === "run_exists" ? r.game : null;
        if (!game) return r.ok || r.problem === "run_exists" ? "server" : r.problem;
        onlineT.rev = game.rev;
        dayStart = r.ok ? game.state : null;
        set({
          game: game.state,
          mode: "online",
          screen: "play",
          panel: null,
          daySheet: null,
          busy: false,
          netIssue: null,
          online: { status: "in_game" },
          account: { accountId: get().account?.accountId ?? null, name: r.ok ? r.name : (get().account?.name ?? null) },
          ...FRESH_FIGHT,
          // Only a life the server has just made is shown its birth city; one that already existed is resumed.
          birthReveal: r.ok,
          narration: { tone: "info", lines: [r.ok ? P(OPENING_LINE, worldWords(game.state, deps.data), deps.data) : ONLINE_TEXT.resumeOnline] },
        });
        return "started";
      },

      dismissBirth() {
        if (get().birthReveal) set({ birthReveal: false });
      },

      leaveOnline() {
        epoch += 1;
        api?.setPreferred(false);
        set({
          ...LOCAL_MODE,
          game: null,
          screen: "title",
          panel: null,
          daySheet: null,
          narration: null,
          ...FRESH_FIGHT,
        });
      },

      async newAccount() {
        if (!api) return;
        api.forget();
        set({ account: null });
        await get().enterOnline();
      },

      playLocal() {
        epoch += 1;
        api?.setPreferred(false);
        set({ ...LOCAL_MODE });
        if (get().slot.status === "ready") get().continueGame();
        else set({ screen: "newGame" });
      },

      retryAction() {
        const { netIssue, game, mode } = get();
        if (!netIssue || netIssue.kind === "auth" || !game || mode !== "online" || !onlineT) return;
        set({ netIssue: null });
        sendOnline(onlineT, netIssue.action, game, true);
      },

      recoveryCode: () => api?.recoveryCode() ?? null,

      onlineRev: () => (get().mode === "online" && get().game && onlineT ? onlineT.rev : null),

      adoptOnline(rev, state) {
        if (get().mode !== "online" || !onlineT) return;
        onlineT.rev = rev;
        set({ game: state });
      },

      dismissIssue() {
        set({ netIssue: null, scene: null });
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

      finishHatch() {
        set({ hatch: null });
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
          narration: { tone: "info", lines: [P(ENDED_LINE[ended.report.kind], game ? worldWords(game, deps.data) : null, deps.data)] },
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
