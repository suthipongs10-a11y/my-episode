import type { OrderDraft } from "../types";

/**
 * A draft from the order page, carried to the media page that finishes it.
 * Kept in sessionStorage for one read: the page takes it once on load.
 */
const KEY = "forge.handoff";

export function handOff(draft: OrderDraft): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ type: draft.type, title: draft.title, params: draft.params }));
  } catch {
    // Private mode without storage: the page simply opens empty.
  }
}

/** The waiting draft for `type`, removed once taken; null when there is none. */
export function takeHandoff(type: string): { title: string; params: Record<string, unknown> } | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as { type?: string; title?: string; params?: Record<string, unknown> };
    if (d.type !== type || !d.params) return null;
    sessionStorage.removeItem(KEY);
    return { title: d.title ?? "", params: d.params };
  } catch {
    return null;
  }
}
