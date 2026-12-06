import { useStore } from "zustand";
import type { ChatState } from "./chat";
import type { FeedState } from "./feed";
import { chatStore, feedStore } from "./instance";

/** Reads one piece of the feed store. Pick a field; do not return a fresh object from the selector. */
export function useFeed<T>(selector: (s: FeedState) => T): T {
  return useStore(feedStore, selector);
}

/** Reads one piece of the chat store. */
export function useChat<T>(selector: (s: ChatState) => T): T {
  return useStore(chatStore, selector);
}

export const feedActions = () => feedStore.getState();
export const chatActions = () => chatStore.getState();
