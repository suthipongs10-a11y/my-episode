// What the client holds about the arena (ON-03): the duel being played (the
// server owns it; this keeps the last view it sent and the events to play), and
// the news inbox with how far the player has read. It decides nothing: a command
// goes to the server and the answer is drawn. Boards, ladders and cards are read
// by their own screens and are not kept here.
import { createStore } from "zustand/vanilla";
import type { gameData } from "../../data";
import { type FightCommand, type FightView, type StepEvent } from "../../engine";
import type { ArenaApi, ChallengeTarget, DuelView, InboxEntry, QuotaView } from "../../platform/arenaApi";
import type { PlaybackStep } from "../battle/usePlayback";
import { challengeText, DUEL_UI, PROBLEM_TEXT } from "../text/arena";
import { reasonSentence } from "../text/thai";

export interface ArenaState {
  /** The duel on screen: one in progress, or one just over whose result sheet is still up. */
  duel: DuelView | null;
  /** Every event of the duel so far, for its log. */
  events: StepEvent[];
  /** The last command, while the screen is still playing it. */
  step: PlaybackStep | null;
  /** The fight screen as it was for the last command; the stage of the ending. */
  stage: FightView | null;
  /** A request of the duel is on its way. */
  waiting: boolean;
  quota: QuotaView | null;
  /** The newest lines of the inbox (newest first), and whether the first read is done. */
  inbox: InboxEntry[];
  inboxState: "idle" | "loading" | "ready" | "failed";
  /** The inbox sheet is up. */
  inboxOpen: boolean;
  /** The highest inbox id the player has seen. */
  seen: number;

  /** Opens what waits on entering the game: a duel left half-played, and the inbox. */
  enter(): Promise<void>;
  /** Starts a duel. Returns what to tell the player when it did not start (or an old duel was resumed), else null. */
  challenge(target: ChallengeTarget): Promise<string | null>;
  /** Sends one command of the duel. Returns what to tell the player when it was not done. */
  command(command: FightCommand): Promise<string | null>;
  forfeit(): Promise<string | null>;
  finishStep(seq: number): void;
  /** The result sheet has been read: the duel leaves the screen. */
  closeDuel(): void;
  refreshInbox(): Promise<void>;
  openInbox(): void;
  /** Closing the sheet counts everything in it as read. */
  closeInbox(): void;
  /** The player has seen the inbox: everything in it is now read. */
  markInboxSeen(): void;
  /** Forgets everything (a different account, or leaving the online world). */
  reset(): void;
}

export interface ArenaDeps {
  api: ArenaApi;
  data: typeof gameData;
  /** Where "seen up to" is kept on this device. */
  seen: { read(): number; write(id: number): void };
}

const EMPTY = {
  duel: null,
  events: [] as StepEvent[],
  step: null,
  stage: null,
  waiting: false,
  quota: null,
  inbox: [] as InboxEntry[],
  inboxState: "idle" as const,
  inboxOpen: false,
};

export function createArenaStore(deps: ArenaDeps) {
  let stepNo = 0;
  /** Bumped when the store is reset, so an answer that comes after is dropped. */
  let epoch = 0;

  return createStore<ArenaState>()((set, get) => {
    /** Takes a duel the server sent whole (a resume, or the state after a conflict). */
    const adopt = (duel: DuelView | null) => {
      if (duel && duel.status === "active") set({ duel, step: null, stage: null, events: [] });
      else set({ duel: null, step: null, stage: null, events: [] });
    };

    const turn = async (send: () => ReturnType<ArenaApi["turn"]>, prev: DuelView): Promise<string | null> => {
      const mine = epoch;
      set({ waiting: true });
      const r = await send();
      if (mine !== epoch) return null;
      set({ waiting: false });
      switch (r.kind) {
        case "ok": {
          const before = prev.fight;
          set({
            duel: r.duel,
            events: [...get().events, ...r.events],
            step: r.events.length > 0 && before ? { seq: ++stepNo, events: r.events, beforeView: before } : null,
            stage: r.duel.status === "done" ? before : null,
          });
          return null;
        }
        case "refused":
          return reasonSentence(r.reason, { data: deps.data });
        case "stale":
          adopt(r.duel);
          return DUEL_UI.stale;
        case "none":
          adopt(null);
          return DUEL_UI.gone;
        case "fail":
          return PROBLEM_TEXT[r.problem];
      }
    };

    return {
      ...EMPTY,
      seen: deps.seen.read(),

      async enter() {
        const mine = epoch;
        set({ seen: deps.seen.read() });
        const [d] = await Promise.all([deps.api.duel(), get().refreshInbox()]);
        if (mine !== epoch || !d.ok) return;
        set({ quota: d.quota });
        // A duel left half-played is picked up where it stopped; a finished one is not shown again.
        if (d.duel && d.duel.status === "active" && get().duel === null) adopt(d.duel);
        // What came while the player was away is told once, on entering.
        else if (unreadCount(get()) > 0) set({ inboxOpen: true });
      },

      async challenge(target) {
        if (get().waiting) return DUEL_UI.waiting;
        const mine = epoch;
        set({ waiting: true });
        const r = await deps.api.challenge(target);
        if (mine !== epoch) return null;
        set({ waiting: false });
        if (r.kind === "started") {
          set({ duel: r.duel, events: r.events, step: null, stage: null, quota: r.quota });
          return null;
        }
        if (r.kind === "active" && r.duel && r.duel.status === "active") adopt(r.duel);
        return challengeText(r);
      },

      async command(command) {
        const { duel, waiting, step } = get();
        if (!duel || duel.status !== "active" || waiting || step) return DUEL_UI.waiting;
        return turn(() => deps.api.turn(duel.seq, command), duel);
      },

      async forfeit() {
        const { duel, waiting } = get();
        if (!duel || duel.status !== "active" || waiting) return DUEL_UI.waiting;
        return turn(() => deps.api.forfeit(duel.seq), duel);
      },

      finishStep(seq) {
        if (get().step?.seq === seq) set({ step: null });
      },

      closeDuel() {
        set({ duel: null, events: [], step: null, stage: null });
      },

      async refreshInbox() {
        const mine = epoch;
        if (get().inboxState === "idle") set({ inboxState: "loading" });
        const r = await deps.api.inbox(0);
        if (mine !== epoch) return;
        if (!r.ok) {
          set({ inboxState: get().inbox.length > 0 ? "ready" : "failed" });
          return;
        }
        set({ inbox: r.entries, inboxState: "ready" });
      },

      openInbox() {
        set({ inboxOpen: true });
      },

      closeInbox() {
        get().markInboxSeen();
        set({ inboxOpen: false });
      },

      markInboxSeen() {
        const top = get().inbox.reduce((m, e) => Math.max(m, e.id), get().seen);
        if (top === get().seen) return;
        deps.seen.write(top);
        set({ seen: top });
      },

      reset() {
        epoch += 1;
        set({ ...EMPTY, seen: deps.seen.read() });
      },
    };
  });
}

/** How many inbox lines are newer than what the player has seen. */
export const unreadCount = (s: Pick<ArenaState, "inbox" | "seen">): number => s.inbox.filter((e) => e.id > s.seen).length;
