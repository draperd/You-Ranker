// Jira-style pagination for mock routes. Choose `defaultMaxResults` and
// `maxResultsCap` to match the real endpoint, so paging bugs show up offline.

export type PageOptions = {
  /** Page size when the request has no (valid) maxResults. Default 50. */
  defaultMaxResults?: number;
  /** The largest page Jira would return. Defaults to `defaultMaxResults`. */
  maxResultsCap?: number;
};

/** The agile / platform "values" envelope. */
export type AgilePage<T> = {
  maxResults: number;
  startAt: number;
  total: number;
  isLast: boolean;
  values: T[];
};

/** The search envelope (`issues`, not `values`). */
export type SearchPage<T> = {
  startAt: number;
  maxResults: number;
  total: number;
  issues: T[];
};

// A non-negative integer, or undefined for anything else.
const parseCount = (value: string | null): number | undefined =>
  value !== null && /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : undefined;

function slice<T>(items: T[], query: URLSearchParams, options: PageOptions) {
  const defaultMaxResults = options.defaultMaxResults ?? 50;
  const cap = options.maxResultsCap ?? defaultMaxResults;
  const startAt = parseCount(query.get("startAt")) ?? 0;
  const requested = parseCount(query.get("maxResults"));
  const maxResults = Math.min(
    requested && requested > 0 ? requested : defaultMaxResults,
    cap
  );
  const page = items.slice(startAt, startAt + maxResults);
  return { startAt, maxResults, total: items.length, page };
}

/** Pages `items` by the query's `startAt`/`maxResults`, agile-style. */
export function pageAgile<T>(
  items: T[],
  query: URLSearchParams,
  options: PageOptions = {}
): AgilePage<T> {
  const { startAt, maxResults, total, page } = slice(items, query, options);
  return {
    maxResults,
    startAt,
    total,
    isLast: startAt + page.length >= total,
    values: page,
  };
}

/** Pages `items` by the query's `startAt`/`maxResults`, search-style. */
export function pageSearch<T>(
  items: T[],
  query: URLSearchParams,
  options: PageOptions = {}
): SearchPage<T> {
  const { startAt, maxResults, total, page } = slice(items, query, options);
  return { startAt, maxResults, total, issues: page };
}
