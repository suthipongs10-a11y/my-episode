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
  type GameState,
  type LoadErrorCode,
  loadGame,
  newGame,
  type PanelId,
  type Protagonist,
  type Reason,
  serializeGame,
  step,
} from "../../engine";
import type { SaveStore } from "../../platform/saveStore";
import { narrate, OPENING_LINE, reasonSentence, RESUME_LINE } from "../text/thai";

/** Every screen. Adding one: add its id here, then an entry in screens/registry.tsx. */
export type ScreenId = "title" | "newGame" | "play" | "map" | "character" | "bag" | "panel";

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

export interface GameStoreState {
  slot: SaveSlot;
  game: GameState | null;
  screen: ScreenId;
  panel: OpenPanel | null;
  narration: Narration | null;
  /** The last save attempt failed; the game goes on in memory. */
  saveFailed: boolean;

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
  openPanel(panel: OpenPanel): void;
  /** Resolves when every save so far has been written (or has failed). */
  whenSaved(): Promise<void>;
}

export interface GameStoreDeps {
  data: typeof gameData;
  saves: SaveStore;
  /** A seed for a new game. The screens make it, the engine only takes it. */
  newSeed: () => number;
}

export function createGameStore(deps: GameStoreDeps) {
  const ctx = { data: deps.data };
  let chain: Promise<void> = Promise.resolve();
  let booting: Promise<void> | null = null;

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
      panel: null,
      narration: null,
      saveFailed: false,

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
          narration: { tone: "info", lines: [RESUME_LINE] },
        });
      },

      perform(action) {
        const { game } = get();
        if (!game) return false;
        const result = step(game, deps.data, action);
        if (!result.ok) {
          set({ narration: { tone: "warn", lines: [reasonSentence(result.reason, ctx)] } });
          return false;
        }
        set({ game: result.state, narration: { tone: "ok", lines: narrate(action, result.events, ctx) } });
        void persist(result.state);
        return true;
      },

      refuse(reason) {
        set({ narration: { tone: "warn", lines: [reasonSentence(reason, ctx)] } });
      },

      go(screen) {
        set({ screen });
      },

      openPanel(panel) {
        set({ screen: "panel", panel });
      },

      whenSaved: () => chain,
    };
  });
}

export type GameStore = ReturnType<typeof createGameStore>;
