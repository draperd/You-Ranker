// A browser fake of @forge/kvs: the get/set/delete subset, persisted in
// localStorage (or kept in memory for tests). It is structurally compatible
// with any `{ get, set }` store interface, e.g. the app's KeyValueStore.

/** The @forge/kvs surface this fake implements. */
export type OfflineKvs = {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T, options?: unknown): Promise<void>;
  delete(key: string): Promise<void>;
};

export type OfflineStorageOptions = {
  /** Prefix for every stored key. Defaults to `forge-offline:kvs:`. */
  namespace?: string;
  /** Defaults to `globalThis.localStorage`. */
  storage?: Storage;
};

export const DEFAULT_KVS_NAMESPACE = "forge-offline:kvs:";

/** A KVS persisted in `storage` (localStorage), under `namespace + key`. */
export function createLocalStorageKvs({
  namespace = DEFAULT_KVS_NAMESPACE,
  storage = globalThis.localStorage,
}: OfflineStorageOptions = {}): OfflineKvs {
  return {
    async get<T = unknown>(key: string) {
      const raw = storage.getItem(namespace + key);
      return raw === null ? undefined : (JSON.parse(raw) as T);
    },
    async set<T = unknown>(key: string, value: T) {
      const raw = JSON.stringify(value);
      if (raw === undefined) {
        storage.removeItem(namespace + key);
      } else {
        storage.setItem(namespace + key, raw);
      }
    },
    async delete(key: string) {
      storage.removeItem(namespace + key);
    },
  };
}

/** An in-memory KVS. Values are JSON-copied on set and get, like a real store. */
export function createMemoryKvs(): OfflineKvs {
  const data = new Map<string, string>();
  return {
    async get<T = unknown>(key: string) {
      const raw = data.get(key);
      return raw === undefined ? undefined : (JSON.parse(raw) as T);
    },
    async set<T = unknown>(key: string, value: T) {
      const raw = JSON.stringify(value);
      if (raw === undefined) {
        data.delete(key);
      } else {
        data.set(key, raw);
      }
    },
    async delete(key: string) {
      data.delete(key);
    },
  };
}

/** Removes every key under `namespace` from `storage`; leaves others alone. */
export function resetOfflineStorage({
  namespace = DEFAULT_KVS_NAMESPACE,
  storage = globalThis.localStorage,
}: OfflineStorageOptions = {}): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(namespace)) keys.push(key);
  }
  keys.forEach((key) => storage.removeItem(key));
}
