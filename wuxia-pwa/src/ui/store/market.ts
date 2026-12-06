// What the client holds about trading (ON-07c): the mailbox with its badge, and
// the flows that change the run (buy, list, cancel, bid, deposit, claim). It
// decides nothing: every request goes to the server, and the answer's `rev` and
// `state` become the game (also after a stale_rev, which carries both).
// Listings and lots are read by their own screens and are not kept here.
import { createStore } from "zustand/vanilla";
import type { gameData } from "../../data";
import type { GameState, Offer } from "../../engine";
import type { Change, MailView, MarketApi } from "../../platform/marketApi";
import { AUCTION_UI as A, MAIL_UI as M, MARKET_PROBLEM_TEXT, MARKET_UI as U, refusalText } from "../text/market";

/** What a flow tells the screen: whether it was done, and the sentence to show. */
export interface Told {
  ok: boolean;
  text: string;
}

export interface MarketState {
  mail: MailView[];
  mailMore: boolean;
  mailState: "idle" | "loading" | "ready" | "failed";
  mailOpen: boolean;
  /** Why entries of the last claim stayed in the box, by mail id. */
  left: Record<number, string>;
  /** A change is on its way. */
  busy: boolean;

  refreshMail(): Promise<void>;
  openMail(): void;
  closeMail(): void;
  claim(ids: number[] | "all"): Promise<Told>;
  buy(id: number, qty: number, name: string): Promise<Told>;
  list(offer: Offer, unitPrice: number, name: string): Promise<Told>;
  cancel(id: number, name: string): Promise<Told>;
  withdrawLot(id: number, name: string): Promise<Told>;
  bid(id: number, amount: number, name: string): Promise<Told>;
  deposit(offer: Offer, opening: number, name: string): Promise<Told>;
  reset(): void;
}

/** The game store, as far as the market needs it. */
export interface GameLink {
  /** The online life's rev; null when the player is not online. */
  rev(): number | null;
  adopt(rev: number, state: GameState): void;
}

export interface MarketDeps {
  api: MarketApi;
  data: typeof gameData;
  game: GameLink;
}

const EMPTY = { mail: [] as MailView[], mailMore: false, mailState: "idle" as const, mailOpen: false, left: {} as Record<number, string>, busy: false };

export function createMarketStore(deps: MarketDeps) {
  let epoch = 0;
  return createStore<MarketState>()((set, get) => {
    /** Runs one change of the run; `done` words the success. Adopts rev and state on ok and on stale. */
    const change = async <T extends object>(send: (rev: number) => Promise<Change<T>>, done: (r: T) => string): Promise<Told> => {
      const rev = deps.game.rev();
      if (rev === null) return { ok: false, text: U.offline };
      if (get().busy) return { ok: false, text: U.working };
      const mine = epoch;
      set({ busy: true });
      const r = await send(rev);
      if (mine !== epoch) return { ok: false, text: "" };
      set({ busy: false });
      switch (r.kind) {
        case "ok":
          deps.game.adopt(r.rev, r.state);
          return { ok: true, text: done(r) };
        case "stale":
          if (r.rev !== null && r.state) deps.game.adopt(r.rev, r.state);
          return { ok: false, text: U.stale };
        case "refused":
          return { ok: false, text: refusalText(deps.data, r.code, r.reason) };
        case "fail":
          return { ok: false, text: MARKET_PROBLEM_TEXT[r.problem] };
      }
    };

    return {
      ...EMPTY,

      async refreshMail() {
        if (deps.game.rev() === null) return;
        const mine = epoch;
        if (get().mailState === "idle") set({ mailState: "loading" });
        const r = await deps.api.mailbox();
        if (mine !== epoch) return;
        if (r.kind !== "ok") {
          set({ mailState: get().mail.length > 0 ? "ready" : "failed" });
          return;
        }
        set({ mail: r.mail, mailMore: r.more, mailState: "ready" });
      },

      openMail() {
        set({ mailOpen: true, left: {} });
        void get().refreshMail();
      },

      closeMail() {
        set({ mailOpen: false });
      },

      async claim(ids) {
        let left: Record<number, string> = {};
        const told = await change(
          (rev) => deps.api.claim(rev, ids),
          (r) => {
            left = {};
            for (const l of r.left) left[l.id] = refusalText(deps.data, l.reason.code, l.reason);
            return r.left.length === 0 ? M.claimedOk(r.claimed.length) : r.claimed.length === 0 ? M.claimedNone : M.claimedSome(r.claimed.length, r.left.length);
          },
        );
        set({ left });
        // What is still in the box (and how many) is the server's to say.
        await get().refreshMail();
        return told;
      },

      async buy(id, qty, name) {
        const told = await change(
          (rev) => deps.api.buy(rev, id, qty),
          (r) => U.boughtOk(name, r.bought.qty, r.bought.total),
        );
        if (told.ok) void get().refreshMail();
        return told;
      },

      async list(offer, unitPrice, name) {
        return change(
          (rev) => deps.api.list(rev, offer, unitPrice),
          (r) => U.listedOk(name, offer.kind === "item" ? offer.qty : 1, r.fee),
        );
      },

      async cancel(id, name) {
        if (deps.game.rev() === null) return { ok: false, text: U.offline };
        if (get().busy) return { ok: false, text: U.working };
        const mine = epoch;
        set({ busy: true });
        const r = await deps.api.cancel(id);
        if (mine !== epoch) return { ok: false, text: "" };
        set({ busy: false });
        if (r.kind === "ok") {
          void get().refreshMail();
          return { ok: true, text: U.cancelledOk(name) };
        }
        return { ok: false, text: r.kind === "refused" ? refusalText(deps.data, r.code, r.reason) : MARKET_PROBLEM_TEXT[r.problem] };
      },

      async withdrawLot(id, name) {
        if (deps.game.rev() === null) return { ok: false, text: U.offline };
        if (get().busy) return { ok: false, text: U.working };
        const mine = epoch;
        set({ busy: true });
        const r = await deps.api.withdrawLot(id);
        if (mine !== epoch) return { ok: false, text: "" };
        set({ busy: false });
        if (r.kind === "ok") {
          void get().refreshMail();
          return { ok: true, text: A.withdrawnOk(name) };
        }
        return { ok: false, text: r.kind === "refused" ? refusalText(deps.data, r.code, r.reason) : MARKET_PROBLEM_TEXT[r.problem] };
      },

      async bid(id, amount, name) {
        return change(
          (rev) => deps.api.bid(rev, id, amount),
          (r) => (r.extended ? A.bidOkExtended(name, amount) : A.bidOk(name, amount)),
        );
      },

      async deposit(offer, opening, name) {
        return change(
          (rev) => deps.api.deposit(rev, offer, opening),
          (r) => A.depositOk(name, r.fee),
        );
      },

      reset() {
        epoch += 1;
        set({ ...EMPTY });
      },
    };
  });
}
