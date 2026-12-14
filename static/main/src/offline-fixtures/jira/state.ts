import { DEFAULT_KVS_NAMESPACE } from "../../forge-offline";
import { INITIAL_RANK } from "./dataset";

// The offline mock Jira's mutable state: the rank order, persisted in
// localStorage under the harness's KVS namespace, so the toolbar's "Reset
// storage" (resetOfflineStorage()) puts it back to INITIAL_RANK. Read on
// every call, never cached, so a reset applies without a reload.

/** `forge-offline:kvs:you-ranker:mock-jira` */
export const MOCK_JIRA_STORAGE_KEY = `${DEFAULT_KVS_NAMESPACE}you-ranker:mock-jira`;

export type MockJiraStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

export interface MockJiraStateOptions {
  /** Defaults to localStorage, or an in-memory store where that's unavailable. */
  storage?: MockJiraStorage;
  key?: string;
  /** The keys a stored order must be a permutation of. Default INITIAL_RANK. */
  initialOrder?: readonly string[];
}

export interface MockJiraState {
  /** Every issue key, in rank order. */
  getOrder(): string[];
  setOrder(keys: readonly string[]): void;
  reset(): void;
}

interface StoredState {
  version: 1;
  order: string[];
}

function memoryStorage(): MockJiraStorage {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
  };
}

// Even reading globalThis.localStorage throws in a sandboxed iframe.
function defaultStorage(): MockJiraStorage {
  try {
    const storage = globalThis.localStorage;
    if (storage) return storage;
  } catch {
    // fall through
  }
  return memoryStorage();
}

function isPermutationOf(
  order: unknown,
  expected: ReadonlySet<string>
): order is string[] {
  if (!Array.isArray(order) || order.length !== expected.size) return false;
  const seen = new Set<string>();
  for (const key of order) {
    if (typeof key !== "string" || !expected.has(key) || seen.has(key)) {
      return false;
    }
    seen.add(key);
  }
  return true;
}

export function createMockJiraState({
  storage,
  key = MOCK_JIRA_STORAGE_KEY,
  initialOrder = INITIAL_RANK,
}: MockJiraStateOptions = {}): MockJiraState {
  // Resolved on first use: creating the routes must not touch storage.
  let resolved: MockJiraStorage | undefined = storage;
  const store = () => (resolved ??= defaultStorage());
  const expected = new Set(initialOrder);

  return {
    getOrder() {
      let raw: string | null = null;
      try {
        raw = store().getItem(key);
      } catch {
        raw = null;
      }
      if (raw !== null) {
        try {
          const parsed = JSON.parse(raw) as Partial<StoredState> | null;
          if (
            parsed?.version === 1 &&
            isPermutationOf(parsed.order, expected)
          ) {
            return [...parsed.order];
          }
        } catch {
          // unparsable: fall back
        }
      }
      return [...initialOrder];
    },
    setOrder(keys) {
      const value: StoredState = { version: 1, order: [...keys] };
      try {
        store().setItem(key, JSON.stringify(value));
      } catch {
        // Quota or sandbox: keep the order in memory for this session.
        resolved = memoryStorage();
        resolved.setItem(key, JSON.stringify(value));
      }
    },
    reset() {
      try {
        store().removeItem(key);
      } catch {
        // nothing to clear
      }
    },
  };
}
