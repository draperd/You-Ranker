import type { OfflineEnv } from "./types";
import { logger } from "./log";

/** `?<param>=` shorthands for top-level context fields. */
const SHORTHANDS = ["locale", "timezone", "accountId"] as const;

// Path segments that could reach Object.prototype.
const UNSAFE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

function setPath(
  target: Record<string, unknown>,
  path: string,
  value: string
): void {
  const segments = path.split(".");
  if (segments.some((s) => s === "" || UNSAFE_SEGMENTS.has(s))) {
    logger.warn(`Ignoring context override "ctx.${path}"`);
    return;
  }
  let node = target;
  for (const segment of segments.slice(0, -1)) {
    const child = node[segment];
    if (typeof child !== "object" || child === null) {
      node[segment] = {};
    }
    node = node[segment] as Record<string, unknown>;
  }
  const last = segments[segments.length - 1];
  if (last !== undefined) node[last] = value;
}

export type ContextResolverOptions = {
  env: Pick<OfflineEnv, "search">;
  /** The current colour mode, mirrored into `context.theme`. */
  getColorMode?: () => "light" | "dark";
};

/**
 * Returns a function that builds the context `view.getContext()` returns:
 * a deep copy of `base` (or of what it returns, read at each call), then `?ctx.<dot.path>=<value>` overrides (string
 * values), then the `?locale=`, `?timezone=` and `?accountId=` shorthands,
 * then `theme: { colorMode }`. The query string is read at each call.
 */
export function createContextResolver(
  base: Record<string, unknown> | (() => Record<string, unknown>),
  { env, getColorMode }: ContextResolverOptions
): () => Record<string, unknown> {
  return () => {
    const source = typeof base === "function" ? base() : base;
    const context = JSON.parse(JSON.stringify(source)) as Record<
      string,
      unknown
    >;
    const params = new URLSearchParams(env.search());
    for (const [key, value] of params) {
      if (key.startsWith("ctx.")) setPath(context, key.slice(4), value);
    }
    for (const key of SHORTHANDS) {
      const value = params.get(key);
      if (value !== null) context[key] = value;
    }
    if (getColorMode) context.theme = { colorMode: getColorMode() };
    return context;
  };
}
