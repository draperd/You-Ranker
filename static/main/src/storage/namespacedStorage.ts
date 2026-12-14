// localStorage namespaced per Jira site and user, for the app's browser
// caches. Every key lives under `you-ranker:v1:<cloudId>:<accountId>:`.
// It never throws: corrupt entries are dropped, a full quota evicts the
// evictable caches and retries once, and a backend that starts failing
// (private mode, blocked storage) is replaced by memory for the session.

/** The Storage surface the app uses; localStorage satisfies it. */
export type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

/** Something that went wrong underneath; reported, never thrown. */
export type StorageProblem =
  | { kind: "corrupt"; key: string }
  | { kind: "quota"; key: string }
  | { kind: "unavailable" };

export type NamespacedStorageOptions = {
  /** The real backend, or null to keep everything in memory. */
  backend: StorageLike | null;
  /** The Jira site, part of the key prefix. */
  cloudId: string;
  /** The Jira user, part of the key prefix. */
  accountId: string;
  /** Logical keys that may be dropped to make room when the quota is full. */
  evictableKeys?: readonly string[];
  /** Told about corrupt entries, a full quota and a lost backend. */
  onProblem?: (problem: StorageProblem) => void;
};

export type NamespacedStorage = {
  /** The stored value, or undefined when missing, corrupt or invalid. */
  getJSON<T>(
    key: string,
    validate: (value: unknown) => value is T
  ): T | undefined;
  /** Stores `value` as JSON; a value with no JSON form removes the key. */
  setJSON(key: string, value: unknown): void;
  remove(key: string): void;
  /** Removes every key under this storage's own prefix, and no others. */
  clearAll(): void;
  /** False when kept in memory (no backend, or after a runtime failure). */
  readonly isPersistent: boolean;
  readonly prefix: string;
};

export const PROBE_KEY = "you-ranker:probe";

/** A Map-backed StorageLike, for tests and as the fallback. */
export function createMemoryBackend(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
    removeItem(key: string) {
      data.delete(key);
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    get length() {
      return data.size;
    },
  };
}

function defaultGetStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  return window.localStorage;
}

/**
 * The browser's localStorage if it is there and writable, else null (it is
 * missing, access throws a SecurityError, or the probe write fails).
 */
export function detectBackend(
  getStorage: () => StorageLike | null | undefined = defaultGetStorage
): StorageLike | null {
  try {
    const storage = getStorage();
    if (!storage) return null;
    storage.setItem(PROBE_KEY, PROBE_KEY);
    storage.removeItem(PROBE_KEY);
    return storage;
  } catch {
    return null;
  }
}

/** Whether `e` is a browser's "storage is full" error. */
export function isQuotaError(e: unknown): boolean {
  return (
    e instanceof DOMException &&
    (e.name === "QuotaExceededError" ||
      e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      e.code === 22)
  );
}

export function createNamespacedStorage({
  backend,
  cloudId,
  accountId,
  evictableKeys = [],
  onProblem = () => undefined,
}: NamespacedStorageOptions): NamespacedStorage {
  const prefix = `you-ranker:v1:${cloudId}:${accountId}:`;
  let store: StorageLike = backend ?? createMemoryBackend();
  let persistent = backend !== null;

  function fallBack(): void {
    if (!persistent) return;
    store = createMemoryBackend();
    persistent = false;
    onProblem({ kind: "unavailable" });
  }

  /** Runs `op` on the store; a failure moves to memory and runs it again. */
  function guarded<T>(op: (s: StorageLike) => T): T {
    try {
      return op(store);
    } catch {
      fallBack();
      return op(store);
    }
  }

  function remove(key: string): void {
    guarded((s) => s.removeItem(prefix + key));
  }

  function write(key: string, raw: string): void {
    try {
      store.setItem(prefix + key, raw);
      return;
    } catch (e) {
      if (!isQuotaError(e)) {
        fallBack();
        store.setItem(prefix + key, raw);
        return;
      }
    }
    for (const evictable of evictableKeys) {
      if (evictable !== key) remove(evictable);
    }
    try {
      store.setItem(prefix + key, raw);
    } catch (e) {
      if (isQuotaError(e)) {
        onProblem({ kind: "quota", key });
        return;
      }
      fallBack();
      store.setItem(prefix + key, raw);
    }
  }

  return {
    getJSON<T>(key: string, validate: (value: unknown) => value is T) {
      const raw = guarded((s) => s.getItem(prefix + key));
      if (raw === null) return undefined;
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        remove(key);
        onProblem({ kind: "corrupt", key });
        return undefined;
      }
      if (!validate(value)) {
        remove(key);
        onProblem({ kind: "corrupt", key });
        return undefined;
      }
      return value;
    },
    setJSON(key: string, value: unknown) {
      const raw = JSON.stringify(value);
      if (raw === undefined) {
        remove(key);
      } else {
        write(key, raw);
      }
    },
    remove,
    clearAll() {
      guarded((s) => {
        const keys: string[] = [];
        for (let i = 0; i < s.length; i++) {
          const key = s.key(i);
          if (key !== null && key.startsWith(prefix)) keys.push(key);
        }
        keys.forEach((key) => s.removeItem(key));
      });
    },
    get isPersistent() {
      return persistent;
    },
    prefix,
  };
}
