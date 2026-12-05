// How an action reaches the engine. Two transports behind one interface: the
// local one runs the engine's step() here (the single-player game, as always),
// the online one sends the action to the server and takes the state it answers
// with. The store does not know which it holds. Nothing here decides a rule.
import { type Action, type GameState, type Reason, step, type StepEvent } from "../../engine";
import type { gameData } from "../../data";
import type { OnlineApi, Problem } from "./online";

/** What came of sending one action. */
export type Outcome =
  | { kind: "done"; state: GameState; events: StepEvent[] }
  /** The engine said no, with its own reason. The state did not change. */
  | { kind: "refused"; reason: Reason }
  /** Another device acted first. `state` is the world as it now is. */
  | { kind: "stale"; state: GameState }
  /** The action did not get an answer (online only). It was not done, as far as this device knows. */
  | { kind: "failed"; problem: Problem };

export interface Transport {
  readonly kind: "local" | "online";
  /** The local transport answers at once; the online one answers when the server has. */
  send(game: GameState, action: Action): Outcome | Promise<Outcome>;
}

export function localTransport(data: typeof gameData): Transport {
  return {
    kind: "local",
    send(game, action) {
      const r = step(game, data, action);
      return r.ok ? { kind: "done", state: r.state, events: r.events } : { kind: "refused", reason: r.reason };
    },
  };
}

export interface OnlineTransport extends Transport {
  readonly kind: "online";
  /** The revision of the life the server holds, as last heard. Sent with every action. */
  rev: number;
}

export function onlineTransport(api: OnlineApi): OnlineTransport {
  const t: OnlineTransport = {
    kind: "online",
    rev: 0,
    async send(_game, action) {
      const r = await api.act(t.rev, action);
      switch (r.kind) {
        case "ok":
          t.rev = r.rev;
          return { kind: "done", state: r.state, events: r.events };
        case "refused":
          t.rev = r.rev;
          return { kind: "refused", reason: r.reason };
        case "stale":
          t.rev = r.rev;
          return r.state ? { kind: "stale", state: r.state } : { kind: "failed", problem: "server" };
        case "fail":
          return { kind: "failed", problem: r.problem };
      }
    },
  };
  return t;
}
