// The REST router behind the `fetchProduct` op (requestJira, requestConfluence,
// requestBitbucket). See docs/OFFLINE_MODE.md §3.6 and "How to add a mock
// route". Generic: no app imports.
import type {
  FailureRule,
  OfflineKnobs,
  OfflineRequest,
  OfflineRoute,
} from "./types";
import { logger } from "./log";

/** The fields of @forge/bridge's `fetchProduct` payload this router reads. */
export type FetchProductPayload = {
  product?: string;
  restPath: string;
  fetchRequestInit?: {
    method?: string;
    body?: string | null;
    headers?: [string, string][] | Record<string, string>;
  };
  isMultipartFormData?: boolean;
  contextAri?: string;
};

/** What the host answers `fetchProduct` with; the bridge builds the Response. */
export type HostFetchResult = {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body?: string;
};

export type OfflineResponseInit = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
};

/** A handler result with an explicit status/headers; see `offlineResponse`. */
export class OfflineResponse {
  constructor(readonly init: OfflineResponseInit) {}
}

/** Return this from a handler to choose the status, body and headers. */
export const offlineResponse = (init: OfflineResponseInit): OfflineResponse =>
  new OfflineResponse(init);

/** Thrown by `offlineError`; the router turns it into an error response. */
export class OfflineHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown
  ) {
    super(`[forge-offline] HTTP ${status}`);
    this.name = "OfflineHttpError";
  }
}

/** A Jira-style error body: `{ errorMessages: [message], errors: {} }`. */
export const jiraError = (message: string) => ({
  errorMessages: [message],
  errors: {},
});

/**
 * `throw offlineError(404)` from a handler to answer with an error. `body`
 * defaults to a Jira-style error; a string becomes its message.
 */
export const offlineError = (status: number, body?: unknown): Error =>
  new OfflineHttpError(
    status,
    body === undefined
      ? jiraError(STATUS_TEXT[status] ?? `HTTP ${status}`)
      : typeof body === "string"
        ? jiraError(body)
        : body
  );

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

// Statuses a Response must not have a body for.
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const BASE_URL = "http://forge-offline.invalid";

const safeDecode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const segments = (path: string) => path.split("/").filter((s) => s !== "");

/**
 * Matches `pathname` against a route pattern by segment: literal segments
 * must be equal, `:name` captures one (decoded) segment, and the segment
 * counts must be equal. Returns the captured params, or null.
 */
export function matchPath(
  pattern: string,
  pathname: string
): Record<string, string> | null {
  const want = segments(pattern);
  const got = segments(pathname).map(safeDecode);
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const wanted = want[i] ?? "";
    const actual = got[i] ?? "";
    if (wanted.startsWith(":")) {
      params[wanted.slice(1)] = actual;
    } else if (wanted !== actual) {
      return null;
    }
  }
  return params;
}

const isPattern = (path: string) => segments(path).some((s) => s[0] === ":");

/** The first failure rule that matches the request, if any. */
export function findFailure(
  rules: FailureRule[],
  method: string,
  pathname: string
): FailureRule | undefined {
  return rules.find(
    (rule) =>
      (!rule.method || rule.method === method) &&
      (isPattern(rule.path)
        ? matchPath(rule.path, pathname) !== null
        : pathname.includes(rule.path))
  );
}

const toHeaderRecord = (
  headers: [string, string][] | Record<string, string> | undefined
): Record<string, string> => {
  const entries = Array.isArray(headers)
    ? headers
    : Object.entries(headers ?? {});
  return Object.fromEntries(entries.map(([k, v]) => [k.toLowerCase(), v]));
};

/** Builds the host's answer from a status and an (unserialised) body. */
export function toHostResult(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): HostFetchResult {
  const allHeaders = {
    "content-type": "application/json",
    ...toHeaderRecord(headers),
  };
  const result: HostFetchResult = {
    status,
    statusText: STATUS_TEXT[status] ?? "",
    headers: allHeaders,
  };
  if (!NULL_BODY_STATUSES.has(status) && body !== undefined) {
    result.body =
      typeof body === "string" && !allHeaders["content-type"].includes("json")
        ? body
        : JSON.stringify(body);
  }
  return result;
}

export type RouterOptions = {
  /** Handed to handlers as `req.context`. */
  context?: Record<string, unknown>;
  /** Fixed latency/failure knobs; ignored when `getKnobs` is given. */
  knobs?: Partial<OfflineKnobs>;
  /**
   * The current latency/failure knobs, read on every request, so runtime
   * changes (e.g. `setFailures()`) apply without recreating the router.
   */
  getKnobs?: () => Partial<OfflineKnobs>;
};

export type OfflineRouter = (
  payload: FetchProductPayload
) => Promise<HostFetchResult>;

/**
 * Creates the `fetchProduct` handler for `routes`. Each router warns once per
 * unmatched method + pathname, so create one per host.
 */
export function createRouter(
  routes: OfflineRoute[],
  options: RouterOptions = {}
): OfflineRouter {
  const warned = new Set<string>();
  const context = options.context ?? {};
  const readKnobs = options.getKnobs ?? (() => options.knobs ?? {});

  return async (payload) => {
    const product = payload.product ?? "jira";
    const init = payload.fetchRequestInit ?? {};
    const method = (init.method ?? "GET").toUpperCase();
    const url = new URL(payload.restPath, BASE_URL);
    const path = url.pathname;
    const label = `${method} ${path}${product === "jira" ? "" : ` (${product})`}`;
    const { latencyMs = 0, failures = [] } = readKnobs();

    if (latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, latencyMs));
    }

    const failure = findFailure(failures, method, path);
    if (failure) {
      return toHostResult(
        failure.status,
        jiraError(`[forge-offline] Injected failure for ${label}`)
      );
    }

    let route: OfflineRoute | undefined;
    let params: Record<string, string> | null = null;
    for (const r of routes) {
      if ((r.product ?? "jira") !== product) continue;
      if ((r.method ?? "GET") !== method) continue;
      params = matchPath(r.path, path);
      if (params) {
        route = r;
        break;
      }
    }
    if (!route || !params) {
      const message = `[forge-offline] No mock for ${label}`;
      if (!warned.has(label)) {
        warned.add(label);
        logger.warn(message);
      }
      return toHostResult(404, jiraError(message));
    }

    const headers = toHeaderRecord(init.headers);
    let body: unknown = init.body ?? null;
    if (typeof body === "string" && body !== "") {
      if ((headers["content-type"] ?? "").includes("json")) {
        try {
          body = JSON.parse(body);
        } catch {
          return toHostResult(
            400,
            jiraError(`[forge-offline] Invalid JSON body for ${label}`)
          );
        }
      }
    } else {
      body = null;
    }

    const req: OfflineRequest = {
      method,
      path,
      params,
      query: url.searchParams,
      rawQuery: safeDecode(url.search.slice(1)),
      body,
      headers,
      context,
    };

    try {
      const result = await route.handler(req);
      if (result instanceof OfflineResponse) {
        return toHostResult(
          result.init.status,
          result.init.body,
          result.init.headers
        );
      }
      return toHostResult(200, result);
    } catch (err) {
      if (err instanceof OfflineHttpError) {
        return toHostResult(err.status, err.body);
      }
      logger.error(`Route for ${label} threw`, err);
      return toHostResult(500, jiraError(String(err)));
    }
  };
}
