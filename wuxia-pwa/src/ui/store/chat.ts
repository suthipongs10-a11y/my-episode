// What the client holds of the realm's chat (ON-04): the lines of each channel,
// the channel on screen, and what was sent or reported. It decides nothing:
// every refusal is the server's, turned into Thai here.
import { createStore } from "zustand/vanilla";
import type { ChatChannel } from "../../engine";
import type { ArenaProblem } from "../../platform/arenaApi";
import type { ChatEntry, FeedApi } from "../../platform/feedApi";
import { PROBLEM_TEXT } from "../text/arena";
import { CHAT_UI, chatRefusalText } from "../text/feed";

/** The newest lines kept for each channel. */
export const CHAT_KEEP_CLIENT = 150;

export interface ChannelState {
  entries: ChatEntry[];
  state: "loading" | "ready" | "failed";
  problem: ArenaProblem | null;
}

export interface ChatState {
  channel: ChatChannel;
  channels: Readonly<Record<ChatChannel, ChannelState>>;
  /** Lines the player reported: gone from their screen at once. */
  reported: ReadonlySet<number>;
  /** A line is on its way. */
  sending: boolean;

  select(channel: ChatChannel): void;
  /** Brings a channel up to date: the newest page, or what came after the last line held. */
  refresh(channel: ChatChannel, full?: boolean): Promise<void>;
  /** Sends one line. Returns what to tell the player when it was not sent, else null. */
  say(channel: ChatChannel, text: string): Promise<string | null>;
  /** Reports a line. Returns what to tell the player, and whether the report was taken. */
  report(id: number, reason: string): Promise<{ ok: boolean; text: string }>;
  reset(): void;
}

export interface ChatDeps {
  api: FeedApi;
}

const blank = (): ChannelState => ({ entries: [], state: "loading", problem: null });
const fresh = (): Record<ChatChannel, ChannelState> => ({ empire: blank(), city: blank(), sect: blank() });

export function createChatStore(deps: ChatDeps) {
  let epoch = 0;
  const busy = new Set<ChatChannel>();

  return createStore<ChatState>()((set, get) => {
    const put = (channel: ChatChannel, part: Partial<ChannelState>) => set({ channels: { ...get().channels, [channel]: { ...get().channels[channel], ...part } } });

    return {
      channel: "empire",
      channels: fresh(),
      reported: new Set<number>(),
      sending: false,

      select(channel) {
        set({ channel });
      },

      async refresh(channel, full = false) {
        if (busy.has(channel)) return;
        const mine = epoch;
        busy.add(channel);
        const held = full ? [] : get().channels[channel].entries;
        const last = held.at(-1)?.id ?? 0;
        if (held.length === 0) put(channel, { state: "loading" });
        const r = await deps.api.chat(channel, last);
        busy.delete(channel);
        if (mine !== epoch) return;
        if (!r.ok) {
          // Lines already on screen stay; only a channel with none says it failed.
          put(channel, held.length > 0 ? { state: "ready" } : { state: "failed", problem: r.problem });
          return;
        }
        const known = new Set(held.map((e) => e.id));
        const merged = [...held, ...r.entries.filter((e) => !known.has(e.id))].slice(-CHAT_KEEP_CLIENT);
        put(channel, { entries: merged, state: "ready", problem: null });
      },

      async say(channel, text) {
        if (get().sending) return CHAT_UI.sending;
        const mine = epoch;
        set({ sending: true });
        const r = await deps.api.say(channel, text);
        if (mine !== epoch) return null;
        set({ sending: false });
        if (r.kind === "sent") {
          void get().refresh(channel);
          return null;
        }
        if (r.kind === "refused") return chatRefusalText(r.code, r.reason, channel);
        return PROBLEM_TEXT[r.problem];
      },

      async report(id, reason) {
        const r = await deps.api.report(id, reason);
        if (r.kind === "fail") return { ok: false, text: PROBLEM_TEXT[r.problem] };
        set({ reported: new Set([...get().reported, id]) });
        return { ok: true, text: r.hidden ? CHAT_UI.reportDoneHidden : r.counted ? CHAT_UI.reportDone : CHAT_UI.reportAgain };
      },

      reset() {
        epoch += 1;
        busy.clear();
        set({ channel: "empire", channels: fresh(), reported: new Set<number>(), sending: false });
      },
    };
  });
}
