import type { OfflineEnv } from "./types";
import { logger } from "./log";

/** The real browser, the default `OfflineEnv`. */
export function createBrowserEnv(): OfflineEnv {
  return {
    search: () => window.location.search,
    hash: () => window.location.hash,
    // replaceState: no extra browser-history entry and no hashchange loop.
    setHash: (hash) => window.history.replaceState(null, "", hash),
    origin: () => window.location.origin,
    href: () => window.location.href,
    parent: () =>
      window.parent && window.parent !== window ? window.parent : null,
    reload: () => window.location.reload(),
    assign: (url) => window.location.assign(url),
    open: (url, target, features) => {
      window.open(url, target, features);
    },
    document: window.document,
    storage: window.sessionStorage,
    matchMedia:
      typeof window.matchMedia === "function"
        ? (query) => window.matchMedia(query)
        : undefined,
  };
}

/**
 * `window.__forgeOffline`, the test and console hooks (created on demand).
 * Other parts of the harness merge into it, so never replace it wholesale.
 */
export function offlineHooks(): Record<string, unknown> {
  const g = globalThis as { __forgeOffline?: Record<string, unknown> };
  g.__forgeOffline ??= {};
  return g.__forgeOffline;
}

/** Logs `[forge-offline] <message>` once per key for this `seen` set. */
export function logOnce(seen: Set<string>, key: string, message: string) {
  if (seen.has(key)) return;
  seen.add(key);
  logger.log(message);
}
