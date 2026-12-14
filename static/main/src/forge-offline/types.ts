// Generic types for the offline Forge host. This directory must not import
// app code (see README.md), so nothing here knows about the app's data.

/** The products @forge/bridge's `request*` functions talk to. */
export type OfflineProduct = "jira" | "confluence" | "bitbucket";

/** The HTTP methods a route can answer. */
export type OfflineMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** What a route handler receives for one `requestJira` (etc.) call. */
export type OfflineRequest = {
  /** Upper-cased; `GET` when the app passed no method. */
  method: string;
  /** The pathname, without the query string. */
  path: string;
  /** `:name` segments of the route's path, URI-decoded. */
  params: Record<string, string>;
  /** The parsed query string (repeated keys: `query.getAll(key)`). */
  query: URLSearchParams;
  /** The decoded query string without "?", for malformed queries. */
  rawQuery: string;
  /** Parsed JSON for a JSON content-type, else the raw string; null if none. */
  body: unknown;
  /** Request headers, with lower-cased names. */
  headers: Record<string, string>;
  /** The host config's `context`. */
  context: Record<string, unknown>;
};

/**
 * A mock REST route. Matched by product, then method, then path pattern
 * (segment by segment; `:name` captures one segment). First match wins.
 */
export type OfflineRoute = {
  /** Defaults to "jira". */
  product?: OfflineProduct;
  /** Defaults to "GET". */
  method?: OfflineMethod;
  /** e.g. "/rest/agile/1.0/board/:boardId/sprint" */
  path: string;
  /**
   * Plain data answers 200 JSON. Return `offlineResponse(...)` to choose the
   * status or headers, or throw `offlineError(status, body?)`.
   */
  handler: (req: OfflineRequest) => unknown | Promise<unknown>;
};

/** Injects a failure for matching requests (see knobs.ts). */
export type FailureRule = {
  /** The status to answer with; 500 by default. */
  status: number;
  /** Upper-cased method to match; any method when omitted. */
  method?: string;
  /**
   * A route pattern with `:param` segments (matched like a route), or else a
   * substring of the request's pathname.
   */
  path: string;
};

/** Dev knobs: latency and failure injection. */
export type OfflineKnobs = {
  /** Delay before every `fetchProduct` answer, in ms. */
  latencyMs: number;
  /** REST failures for `fetchProduct` (`?offlineFail=`). */
  failures: FailureRule[];
  /** Function keys whose `invoke` rejects (`?offlineFailInvoke=`). */
  invokeFailures: string[];
};

/**
 * The host's runtime knobs (see `createKnobController()`); the router and
 * `invoke` read them on every call, so changes apply without a reload.
 */
export type OfflineKnobController = {
  /** The current knobs. Treat as read-only; the setters replace the lists. */
  get(): OfflineKnobs;
  /**
   * Replaces the REST failure rules with `rules` (`offlineFail` syntax);
   * malformed rules are dropped with a warning. Returns the parsed rules.
   */
  setFailures(rules: string[]): FailureRule[];
  /** Replaces the function keys whose `invoke` rejects. */
  setInvokeFailures(keys: string[]): void;
  /** Clears both failure lists; latency is left alone. */
  clearFailures(): void;
};

/** The `context` a resolver function receives (see resolvers/invoke.ts). */
export type OfflineResolverContext = Record<string, unknown>;

/**
 * Emulates a resolver function (`invoke(functionKey, payload)`). Like
 * @forge/resolver, it gets `{ payload, context }`.
 */
export type OfflineResolver = (req: {
  payload: unknown;
  context: OfflineResolverContext;
}) => unknown | Promise<unknown>;

/** A theme colour mode; `auto` follows the OS setting. */
export type OfflineColorMode = "light" | "dark" | "auto";

/** Defaults for the stubbed platform ops (see stubs.ts). */
export type OfflineStubConfig = {
  /** `rovo.isEnabled()`. Default `false`. */
  isRovoEnabled?: boolean;
  /** `getCookieConsentPreferences()`. Default `null`. */
  cookieConsentPreferences?: unknown;
  /** What `initFeatureFlags` resolves (the bridge's evaluator input). Default `{}`. */
  featureFlags?: Record<string, unknown>;
};

/** What an app supplies to run offline. */
export type OfflineAppConfig = {
  /**
   * The base of `view.getContext()`. Each call returns a copy, with URL
   * overrides (`?ctx.<path>=`, `?locale=`, `?timezone=`, `?accountId=`) and the
   * current `theme` applied (see context.ts).
   */
  context: Record<string, unknown>;
  /** REST routes for `requestJira`. */
  routes: OfflineRoute[];
  /** Resolver functions for `invoke`, keyed by function key. */
  resolvers: Record<string, OfflineResolver>;
  /** Latency and failure injection; see `readOfflineKnobs()`. */
  knobs?: Partial<OfflineKnobs>;
  /** Extra or overriding fields for the context resolvers receive. */
  resolverContext?: Record<string, unknown>;
  /** Colour mode when neither `?theme=` nor sessionStorage sets one. Default `light`. */
  colorMode?: OfflineColorMode;
  /** Defaults for stubbed platform ops. */
  stubs?: OfflineStubConfig;
};

/**
 * The browser the host runs in. Injectable (`createOfflineHost(config, env)`)
 * so tests don't need to touch `window.location`; see `createBrowserEnv()`.
 */
export type OfflineEnv = {
  /** The page's query string, e.g. `?theme=dark` (read at each call). */
  search(): string;
  /** The page's hash, e.g. `#/settings`. */
  hash(): string;
  /** Replaces the page's hash without adding a browser-history entry. */
  setHash(hash: string): void;
  /** The page's origin, the fallback for `router.getUrl`. */
  origin(): string;
  /** The page's full URL; modal iframes load it (see modal.ts). */
  href(): string;
  /**
   * The parent window when this page is in a frame, else `null` (see
   * frame.ts). Optional: envs without it are treated as the top frame.
   */
  parent?(): unknown;
  reload(): void;
  assign(url: string): void;
  open(url: string, target: string, features: string): void;
  document: Document;
  /** Where the theme choice is persisted (sessionStorage by default). */
  storage: Storage;
  matchMedia?: (query: string) => { matches: boolean };
};

/** The host's theme state (see theme.ts). */
export type OfflineThemeController = {
  /** The chosen mode (`auto` is not resolved). */
  getTheme(): OfflineColorMode;
  /** The chosen mode with `auto` resolved through `matchMedia`. */
  getColorMode(): "light" | "dark";
  /** `view.theme.enable()`: applies the mode with `setGlobalTheme`. */
  enable(): Promise<void>;
  /** Persists `mode`, re-applies it if theming is enabled and notifies subscribers. */
  setTheme(mode: OfflineColorMode): Promise<void>;
  /** Subscribes to theme changes; returns an unsubscribe function. */
  onThemeChange(callback: (mode: OfflineColorMode) => void): () => void;
};

/**
 * Which frame an op came from: a modal iframe's proxy host passes its modal's
 * id as `callBridge`'s third argument (see frame.ts). Omitted for the top frame.
 */
export type OfflineFrame = { modalId: string };

/** A fake Forge host: answers the ops @forge/bridge sends to `callBridge`. */
export type OfflineHost = {
  /**
   * The bridge passes `(op, payload)`; `frame` is internal, added by a modal
   * frame's proxy host.
   */
  callBridge: (
    op: string,
    payload?: unknown,
    frame?: OfflineFrame
  ) => Promise<unknown>;
  /** Set by `createOfflineHost`; hand-built hosts (tests) may omit it. */
  theme?: OfflineThemeController;
  /** Counts from `emitFrontendCustomMetric` (metric name -> total). */
  metrics?: Map<string, number>;
  /** Internal handle on the host's open modals, used by modal frames. */
  modals?: OfflineModalHandle;
  /** The recent bridge ops (see oplog.ts); the dev toolbar shows them. */
  opLog?: OfflineOpLog;
  /** The host's flag toasts (see flags.ts). */
  flags?: OfflineFlagHost;
  /** Runtime latency/failure knobs; hand-built hosts may omit it. */
  knobs?: OfflineKnobController;
  /**
   * Clears flags, the op log and recorded navigations (not storage, the
   * theme or injected failures).
   */
  reset?(): void;
};

/** A flag shown by `showFlag`, as listed on `window.__forgeOffline.flags`. */
export type OfflineFlagRecord = {
  /** `String(options.id)`. */
  id: string;
  title: string;
  /** `appearance ?? type ?? "info"`. */
  type: "info" | "success" | "warning" | "error";
  /** `Date.now()` when it was shown. */
  shownAt: number;
  /** `Date.now()` when it was dismissed, closed, timed out or replaced. */
  closedAt?: number;
};

/** The host's flag toasts: the `showFlag` / `closeFlag` ops (flags.ts). */
export type OfflineFlagHost = {
  /** `showFlag`: renders (or replaces, by id) a toast. Always `true`. */
  show(payload: unknown): boolean;
  /** `closeFlag({ id })`: removes the toast; `false` for an unknown id. */
  close(payload: unknown): boolean;
  /** Every flag shown so far (closed ones too), oldest first. */
  list(): OfflineFlagRecord[];
  /** Removes all toasts and forgets the history. */
  clear(): void;
};

/** One bridge op, as recorded by the op log (oplog.ts). */
export type OfflineOpRecord = {
  /** The bridge op, e.g. `fetchProduct`. */
  op: string;
  /** A short description, e.g. `GET /rest/agile/1.0/board` (see `summarizeOp`). */
  summary: string;
  /** `Date.now()` when the op settled. */
  at: number;
  /** The modal frame the op came from, if any. */
  modalId?: string;
  /** `false` when the op rejected or a `fetchProduct` answered >= 400. */
  ok: boolean;
  /** The HTTP status of a `fetchProduct`. */
  status?: number;
  /** The rejection's message. */
  error?: string;
};

/** A ring buffer of recent bridge ops. */
export type OfflineOpLog = {
  /** Appends `entry`, dropping the oldest past the limit. */
  record(entry: OfflineOpRecord): void;
  /** Copies of the recorded ops, oldest first. */
  list(): OfflineOpRecord[];
  /** Forgets every recorded op. */
  clear(): void;
  /** Called after every change; returns an unsubscribe function. */
  subscribe(callback: () => void): () => void;
};

/** What a modal frame's proxy host may ask of the parent's modal host. */
export type OfflineModalHandle = {
  /**
   * Escape was pressed inside the modal's iframe: closes it (with no
   * payload) if it's the topmost modal and was opened with `closeOnEscape`.
   */
  requestEscape(modalId: string): void;
};

/** Handlers for a family of bridge ops, keyed by op name (internal). */
export type OfflineOpTable = Record<
  string,
  (payload: unknown) => unknown | Promise<unknown>
>;
