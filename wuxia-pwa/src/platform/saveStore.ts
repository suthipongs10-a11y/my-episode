// Where the save text lives: one slot, in IndexedDB, or in localStorage when
// IndexedDB cannot be opened (some private-browsing modes, old WebViews), or
// in memory when neither works, so the game still runs. The engine makes and
// reads the text (serializeGame / loadGame); this file only keeps it.

export type SaveBackend = "indexeddb" | "localstorage" | "memory";

export interface SaveStore {
  /** Writes the slot, replacing what was there. */
  save(text: string): Promise<void>;
  /** The slot's text, or null when there is no save. */
  load(): Promise<string | null>;
  /** Empties the slot. Removing an empty slot is fine. */
  remove(): Promise<void>;
  /** Where the slot actually lives, after any fallback. */
  backend(): Promise<SaveBackend>;
}

/** Same interface, kept in memory. For tests, and the last fallback. */
export function createMemoryStore(): SaveStore {
  let slot: string | null = null;
  return {
    save: async (text) => {
      slot = text;
    },
    load: async () => slot,
    remove: async () => {
      slot = null;
    },
    backend: async () => "memory",
  };
}

/** The slot in a Web Storage object under `key`. */
export function createLocalStorageStore(storage: Storage, key: string = SAVE_KEY): SaveStore {
  return {
    save: async (text) => storage.setItem(key, text),
    load: async () => storage.getItem(key),
    remove: async () => storage.removeItem(key),
    backend: async () => "localstorage",
  };
}

export const SAVE_KEY = "wuxia-pwa:save";
const DB_NAME = "wuxia-pwa";
const DB_VERSION = 1;
const STORE = "saves";
const SLOT = "slot1";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function openDb(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    req.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

function idbStore(db: IDBDatabase): SaveStore {
  const run = async <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const tx = db.transaction(STORE, mode);
    // Listen before the request runs, so a fast commit is not missed.
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
    const [result] = await Promise.all([request(op(tx.objectStore(STORE))), committed]);
    return result;
  };
  return {
    save: async (text) => {
      await run("readwrite", (s) => s.put(text, SLOT));
    },
    load: async () => {
      const v: unknown = await run("readonly", (s) => s.get(SLOT));
      return typeof v === "string" ? v : null;
    },
    remove: async () => {
      await run("readwrite", (s) => s.delete(SLOT));
    },
    backend: async () => "indexeddb",
  };
}

export interface SaveStoreOptions {
  /** Defaults to globalThis.indexedDB. null forces the fallback. */
  indexedDB?: IDBFactory | null;
  /** Defaults to globalThis.localStorage. null skips it. */
  localStorage?: Storage | null;
  /** IndexedDB database name. */
  dbName?: string;
}

function globalIndexedDb(): IDBFactory | null {
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
}

function globalLocalStorage(): Storage | null {
  try {
    // Reading the property itself throws in some browsers when storage is blocked.
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = `${SAVE_KEY}:probe`;
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

/**
 * The game's save slot. Picks the backend on first use: IndexedDB if it opens,
 * else localStorage, else memory. The choice holds for the store's lifetime.
 */
export function createSaveStore(options: SaveStoreOptions = {}): SaveStore {
  let chosen: Promise<SaveStore> | null = null;
  const pick = async (): Promise<SaveStore> => {
    const factory = options.indexedDB === undefined ? globalIndexedDb() : options.indexedDB;
    if (factory) {
      try {
        return idbStore(await openDb(factory, options.dbName ?? DB_NAME));
      } catch {
        // fall through to localStorage
      }
    }
    const storage = options.localStorage === undefined ? globalLocalStorage() : options.localStorage;
    if (storage) return createLocalStorageStore(storage);
    return createMemoryStore();
  };
  const store = () => (chosen ??= pick());
  return {
    save: async (text) => (await store()).save(text),
    load: async () => (await store()).load(),
    remove: async () => (await store()).remove(),
    backend: async () => (await store()).backend(),
  };
}
