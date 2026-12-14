// A day-long browser cache of Jira's status → status category map, so the
// ranker doesn't refetch /rest/api/3/status on every page load.
import type { NamespacedStorage } from "./namespacedStorage";

export const STATUS_CATEGORY_CACHE_KEY = "status_category_map";

/** How long a fetched map stays fresh: 24 hours. */
export const STATUS_CATEGORY_TTL_MS = 24 * 60 * 60 * 1000;

/** Status id → its name and status category key (new/indeterminate/done). */
export type StatusCategoryMap = Record<
  string,
  { name: string; categoryKey: string }
>;

type Stored = { fetchedAt: number; statuses: StatusCategoryMap };

export type StatusCategoryCacheOptions = {
  /** The clock, in epoch ms. Defaults to `Date.now`. */
  now?: () => number;
};

export type StatusCategoryCache = {
  /** The cached map while it is fresh, else undefined. */
  get(now?: number): StatusCategoryMap | undefined;
  set(statuses: StatusCategoryMap, now?: number): void;
  clear(): void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStored(value: unknown): value is Stored {
  if (!isRecord(value)) return false;
  if (typeof value.fetchedAt !== "number" || !Number.isFinite(value.fetchedAt))
    return false;
  const { statuses } = value;
  if (!isRecord(statuses)) return false;
  return Object.values(statuses).every(
    (status) =>
      isRecord(status) &&
      typeof status.name === "string" &&
      typeof status.categoryKey === "string"
  );
}

export function createStatusCategoryCache(
  storage: NamespacedStorage,
  { now: clock = Date.now }: StatusCategoryCacheOptions = {}
): StatusCategoryCache {
  return {
    get(now = clock()) {
      const stored = storage.getJSON(STATUS_CATEGORY_CACHE_KEY, isStored);
      if (stored === undefined) return undefined;
      const age = now - stored.fetchedAt;
      return age >= 0 && age < STATUS_CATEGORY_TTL_MS
        ? stored.statuses
        : undefined;
    },
    set(statuses, now = clock()) {
      const stored: Stored = { fetchedAt: now, statuses };
      storage.setJSON(STATUS_CATEGORY_CACHE_KEY, stored);
    },
    clear() {
      storage.remove(STATUS_CATEGORY_CACHE_KEY);
    },
  };
}
