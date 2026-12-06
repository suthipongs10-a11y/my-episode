// What the client holds of the realm's announcements (ON-04): the newest lines,
// whether the list is open, and how it is brought up to date. It decides
// nothing: the server says what was announced and the screens draw it.
import { createStore } from "zustand/vanilla";
import type { FeedApi, FeedEntry } from "../../platform/feedApi";

/** The newest announcements kept in memory: older ones are asked for a page at a time. */
export const FEED_KEEP_CLIENT = 100;

export interface FeedState {
  /** Newest first. */
  entries: FeedEntry[];
  state: "idle" | "loading" | "ready" | "failed";
  /** The list sheet is up. */
  listOpen: boolean;
  /** An older page may still exist. */
  hasMore: boolean;
  loadingOlder: boolean;
  /** Fetches what is new (the first page, when nothing is held yet). */
  refresh(): Promise<void>;
  loadOlder(): Promise<void>;
  openList(): void;
  closeList(): void;
  /** Forgets everything (a different account, or leaving the online world). */
  reset(): void;
}

export interface FeedDeps {
  api: FeedApi;
  /** Rows in a full page, from the data (empire.json feed.pageSize). */
  pageSize: number;
}

const EMPTY = { entries: [] as FeedEntry[], state: "idle" as const, listOpen: false, hasMore: true, loadingOlder: false };

export function createFeedStore(deps: FeedDeps) {
  /** Bumped when the store is reset, so an answer that comes after is dropped. */
  let epoch = 0;
  let busy = false;

  return createStore<FeedState>()((set, get) => ({
    ...EMPTY,

    async refresh() {
      if (busy) return;
      const mine = epoch;
      busy = true;
      const newest = get().entries[0]?.id ?? 0;
      if (get().state === "idle") set({ state: "loading" });
      const r = await deps.api.feed(newest > 0 ? { after: newest } : {});
      busy = false;
      if (mine !== epoch) return;
      if (!r.ok) {
        set({ state: get().entries.length > 0 ? "ready" : "failed" });
        return;
      }
      const known = new Set(get().entries.map((e) => e.id));
      const fresh = r.entries.filter((e) => !known.has(e.id));
      const merged = [...fresh, ...get().entries].sort((a, b) => b.id - a.id).slice(0, FEED_KEEP_CLIENT);
      set({ entries: merged, state: "ready", ...(newest === 0 ? { hasMore: r.entries.length >= deps.pageSize } : {}) });
    },

    async loadOlder() {
      const { entries, loadingOlder, hasMore } = get();
      const oldest = entries.at(-1)?.id;
      if (loadingOlder || !hasMore || oldest === undefined) return;
      const mine = epoch;
      set({ loadingOlder: true });
      const r = await deps.api.feed({ before: oldest });
      if (mine !== epoch) return;
      if (!r.ok) {
        set({ loadingOlder: false });
        return;
      }
      const known = new Set(get().entries.map((e) => e.id));
      set({ entries: [...get().entries, ...r.entries.filter((e) => !known.has(e.id))], loadingOlder: false, hasMore: r.entries.length >= deps.pageSize });
    },

    openList() {
      set({ listOpen: true });
    },

    closeList() {
      set({ listOpen: false });
    },

    reset() {
      epoch += 1;
      busy = false;
      set({ ...EMPTY });
    },
  }));
}
