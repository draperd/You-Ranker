// A browser cache of when each issue entered its current status category,
// keyed by issue key and valid only for the issue's exact `updated` stamp.
// Working it out needs the issue's changelog, so a hit saves a request.
// Everything lives under one key, parsed once and kept in memory
// (write-through); the oldest-written entries are pruned past a cap.
import type { NamespacedStorage } from "./namespacedStorage";

export const CATEGORY_ENTRY_CACHE_KEY = "category_entry_cache";

export const DEFAULT_MAX_CATEGORY_ENTRIES = 5000;

/** What the cache answers for an issue. */
export type CategoryEntry = {
  categoryKey: string;
  /** Epoch ms the issue entered `categoryKey`. */
  categoryEnteredAt: number;
};

/** One issue's entry to store. */
export type CategoryEntryInput = CategoryEntry & {
  issueKey: string;
  /** The issue's `updated` field; a lookup hits only on this exact string. */
  updated: string;
};

type StoredEntry = CategoryEntry & { updated: string; seq: number };
type Stored = { seq: number; entries: Record<string, StoredEntry> };

export type CategoryEntryCacheOptions = {
  /** Entries kept at most; the oldest-written go first. Defaults to 5000. */
  maxEntries?: number;
};

export type CategoryEntryCache = {
  /** The entry for `issueKey`, if it was stored for this exact `updated`. */
  get(issueKey: string, updated: string): CategoryEntry | undefined;
  /** Stores (or overwrites) entries, then prunes; one write per call. */
  setMany(entries: readonly CategoryEntryInput[]): void;
  clear(): void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStored(value: unknown): value is Stored {
  if (!isRecord(value) || !isFiniteNumber(value.seq)) return false;
  const { entries } = value;
  if (!isRecord(entries)) return false;
  return Object.values(entries).every(
    (entry) =>
      isRecord(entry) &&
      typeof entry.updated === "string" &&
      typeof entry.categoryKey === "string" &&
      isFiniteNumber(entry.categoryEnteredAt) &&
      isFiniteNumber(entry.seq)
  );
}

export function createCategoryEntryCache(
  storage: NamespacedStorage,
  { maxEntries = DEFAULT_MAX_CATEGORY_ENTRIES }: CategoryEntryCacheOptions = {}
): CategoryEntryCache {
  let memo: Stored | undefined;

  function load(): Stored {
    if (memo === undefined) {
      memo = storage.getJSON(CATEGORY_ENTRY_CACHE_KEY, isStored) ?? {
        seq: 0,
        entries: {},
      };
    }
    return memo;
  }

  return {
    get(issueKey, updated) {
      const { entries } = load();
      if (!Object.prototype.hasOwnProperty.call(entries, issueKey))
        return undefined;
      const entry = entries[issueKey];
      if (entry === undefined || entry.updated !== updated) return undefined;
      return {
        categoryKey: entry.categoryKey,
        categoryEnteredAt: entry.categoryEnteredAt,
      };
    },
    setMany(inputs) {
      const stored = load();
      for (const {
        issueKey,
        updated,
        categoryKey,
        categoryEnteredAt,
      } of inputs) {
        stored.seq += 1;
        stored.entries[issueKey] = {
          updated,
          categoryKey,
          categoryEnteredAt,
          seq: stored.seq,
        };
      }
      const all = Object.entries(stored.entries);
      const excess = all.length - maxEntries;
      if (excess > 0) {
        all.sort(([, a], [, b]) => a.seq - b.seq);
        for (const [key] of all.slice(0, excess)) delete stored.entries[key];
      }
      storage.setJSON(CATEGORY_ENTRY_CACHE_KEY, stored);
    },
    clear() {
      memo = { seq: 0, entries: {} };
      storage.remove(CATEGORY_ENTRY_CACHE_KEY);
    },
  };
}
