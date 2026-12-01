// P1-01 acceptance 10: the save slot. One suite, run against the in-memory
// store, the real store on IndexedDB (fake-indexeddb, a full implementation of
// the browser API), and the real store falling back to localStorage.
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { serializeGame } from "../src/engine";
import {
  createMemoryStore,
  createSaveStore,
  SAVE_KEY,
  type SaveBackend,
  type SaveStore,
} from "../src/platform/saveStore";
import { fiveDays } from "./engine_helpers";

/** A minimal Web Storage, as node has none. */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

/** An IndexedDB that exists but cannot open, as in some private-browsing modes. */
const brokenIndexedDb = {
  open() {
    throw new DOMException("The operation is insecure.", "SecurityError");
  },
} as unknown as IDBFactory;

const text = serializeGame(fiveDays());

const kinds: [string, SaveBackend, () => SaveStore][] = [
  ["memory", "memory", () => createMemoryStore()],
  ["IndexedDB", "indexeddb", () => createSaveStore({ indexedDB: new IDBFactory(), localStorage: null })],
  ["localStorage (no IndexedDB)", "localstorage", () => createSaveStore({ indexedDB: null, localStorage: new MemoryStorage() })],
  ["localStorage (IndexedDB broken)", "localstorage", () => createSaveStore({ indexedDB: brokenIndexedDb, localStorage: new MemoryStorage() })],
];

describe.each(kinds)("acceptance 10: %s store", (_name, backend, make) => {
  it("uses the expected backend", async () => {
    expect(await make().backend()).toBe(backend);
  });

  it("loads null when nothing was saved", async () => {
    expect(await make().load()).toBeNull();
  });

  it("loads back exactly what was saved, and the latest save wins", async () => {
    const store = make();
    await store.save("first");
    await store.save(text);
    expect(await store.load()).toBe(text);
  });

  it("loads null after remove, and removing an empty slot is fine", async () => {
    const store = make();
    await store.remove();
    await store.save(text);
    await store.remove();
    expect(await store.load()).toBeNull();
  });
});

describe("acceptance 10: fallback", () => {
  it("with IndexedDB unusable, the text is in localStorage under the save key", async () => {
    const storage = new MemoryStorage();
    const store = createSaveStore({ indexedDB: brokenIndexedDb, localStorage: storage });
    await store.save(text);
    expect(storage.getItem(SAVE_KEY)).toBe(text);
  });

  it("with neither, it keeps the save in memory so the game still runs", async () => {
    const store = createSaveStore({ indexedDB: null, localStorage: null });
    expect(await store.backend()).toBe("memory");
    await store.save(text);
    expect(await store.load()).toBe(text);
  });

  it("IndexedDB keeps the save across store objects, as across page loads", async () => {
    const idb = new IDBFactory();
    await createSaveStore({ indexedDB: idb }).save(text);
    expect(await createSaveStore({ indexedDB: idb }).load()).toBe(text);
  });
});
