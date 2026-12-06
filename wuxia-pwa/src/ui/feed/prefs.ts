// Per-device choices about the realm's announcements and chat (ON-04): whether
// the running line is shown, and whom the player has muted. Never part of the
// save and never sent anywhere: like the other device preferences (scene/pace.ts)
// they live in the browser, and everything works without them.
import { useSyncExternalStore } from "react";

const TICKER_KEY = "wuxia.feed.ticker";
const MUTED_KEY = "wuxia.chat.muted";

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // blocked storage: the choice lasts until the page is closed
  }
}

// One tiny store for both, so a component re-reads when either changes.
let ticker = true;
let muted: readonly MutedPlayer[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export interface MutedPlayer {
  publicId: string;
  name: string;
}

function load(): void {
  if (loaded) return;
  loaded = true;
  ticker = read(TICKER_KEY) !== "off";
  try {
    const raw = JSON.parse(read(MUTED_KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) {
      muted = raw.filter((m): m is MutedPlayer => typeof m === "object" && m !== null && typeof (m as MutedPlayer).publicId === "string" && typeof (m as MutedPlayer).name === "string");
    }
  } catch {
    muted = [];
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function tickerOn(): boolean {
  load();
  return ticker;
}

export function setTicker(on: boolean): void {
  load();
  ticker = on;
  write(TICKER_KEY, on ? "on" : "off");
  emit();
}

export function mutedList(): readonly MutedPlayer[] {
  load();
  return muted;
}

export function mute(player: MutedPlayer): void {
  load();
  if (muted.some((m) => m.publicId === player.publicId)) return;
  muted = [...muted, player];
  write(MUTED_KEY, JSON.stringify(muted));
  emit();
}

export function unmute(publicId: string): void {
  load();
  muted = muted.filter((m) => m.publicId !== publicId);
  write(MUTED_KEY, JSON.stringify(muted));
  emit();
}

export const useTickerOn = (): boolean => useSyncExternalStore(subscribe, tickerOn, () => true);
export const useMuted = (): readonly MutedPlayer[] => useSyncExternalStore(subscribe, mutedList, () => []);

/** Test hook: forget what was read, so the next read goes to storage again. */
export function resetPrefs(): void {
  loaded = false;
  ticker = true;
  muted = [];
  emit();
}
