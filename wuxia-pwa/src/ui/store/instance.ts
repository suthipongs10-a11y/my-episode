// The store the app runs on: the real data, the real save slot, a random seed.
import { gameData } from "../../data";
import { createArenaApi } from "../../platform/arenaApi";
import { createFeedApi } from "../../platform/feedApi";
import { createMarketApi } from "../../platform/marketApi";
import { createMarketStore } from "./market";
import { createSaveStore } from "../../platform/saveStore";
import { readDevMode } from "../dev";
import { createArenaStore } from "./arena";
import { createChatStore } from "./chat";
import { createFeedStore } from "./feed";
import { createGameStore } from "./gameStore";
import { trackWorld } from "../world/places";
import { createHttpApi } from "./online";

/** A seed for a new game. Made here, in the screens, never in the engine. */
function randomSeed(): number {
  try {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] ?? Date.now();
  } catch {
    return Date.now() >>> 0;
  }
}

/**
 * The test events of tests/fixtures/events/ (P3-01), added only on the dev
 * server opened with ?dev=1, so the tester can call them from the panel while
 * the game's own src/data/events/ has none. import.meta.env.DEV is false in a
 * build, so the files are never part of one.
 */
type GameEvent = (typeof gameData.events)[number];
const testEvents: GameEvent[] =
  import.meta.env.DEV && readDevMode()
    ? Object.values(
        import.meta.glob<GameEvent[]>("../../../tests/fixtures/events/*.json", { eager: true, import: "default" }),
      ).flat()
    : [];

export const data = testEvents.length === 0 ? gameData : { ...gameData, events: [...gameData.events, ...testEvents] };
const onlineApi = createHttpApi();
export const gameStore = createGameStore({ data, saves: createSaveStore(), newSeed: randomSeed, dev: readDevMode(), online: onlineApi });

/** ON-03: the duel and the inbox. Their requests carry the same token as the game's. */
const SEEN_KEY = "wuxia.arena.seen";
const seenKey = (): string => `${SEEN_KEY}.${gameStore.getState().account?.accountId ?? "none"}`;
export const arenaApi = createArenaApi({ token: () => onlineApi.recoveryCode() });
export const arenaStore = createArenaStore({
  api: arenaApi,
  data,
  seen: {
    read: () => {
      try {
        return Number(globalThis.localStorage?.getItem(seenKey()) ?? 0) || 0;
      } catch {
        return 0;
      }
    },
    write: (id) => {
      try {
        globalThis.localStorage?.setItem(seenKey(), String(id));
      } catch {
        // blocked storage: the badge comes back next visit
      }
    },
  },
});

/** ON-04: the announcements and the chat, on the same token. */
export const feedApi = createFeedApi({ token: () => onlineApi.recoveryCode() });
export const feedStore = createFeedStore({ api: feedApi, pageSize: data.world.empire.feed.pageSize });
export const chatStore = createChatStore({ api: feedApi });
/** ON-07c: the market, the auction house and the mailbox share the game's token and its rev. */
export const marketApi = createMarketApi({ token: () => onlineApi.recoveryCode() });
export const marketStore = createMarketStore({
  api: marketApi,
  data,
  game: { rev: () => gameStore.getState().onlineRev(), adopt: (rev, state) => gameStore.getState().adoptOnline(rev, state) },
});

// Keep the place words of the life on screen where the text layer can read them.
gameStore.subscribe((s) => trackWorld(s.game, data));
