import { createContextResolver } from "./context";
import { createBrowserEnv, offlineHooks } from "./env";
import { createEventBus } from "./events";
import { createFlagHost } from "./flags";
import { createFrameProxyHost, detectModalFrame } from "./frame";
import { createKnobController } from "./knobs";
import { createModalHost } from "./modal";
import { createRouterOps } from "./navigation";
import { createOpLog, summarizeOp } from "./oplog";
import {
  createOfflineInvoke,
  resetOfflineStorage,
  type OfflineInvokeRequest,
} from "./resolvers";
import {
  createRouter,
  type FetchProductPayload,
  type HostFetchResult,
} from "./router";
import { createStubOps } from "./stubs";
import { createThemeController, getTheme, setTheme } from "./theme";
import { mountOfflineToolbar } from "./toolbar";
import type {
  OfflineAppConfig,
  OfflineEnv,
  OfflineFrame,
  OfflineHost,
  OfflineOpTable,
} from "./types";
import { createViewOps } from "./view";
import { logger } from "./log";

// The fields of @forge/bridge's `invoke` payload this host reads.
type InvokePayload = OfflineInvokeRequest;

/**
 * Creates a fake Forge host for `config`. Install it with
 * `installOfflineHost()` before @forge/bridge is first imported. `env` is the
 * browser it runs in (query string, hash, navigation, storage); tests inject
 * one instead of touching `window.location`.
 */
export function createOfflineHost(
  config: OfflineAppConfig,
  env: OfflineEnv = createBrowserEnv()
): OfflineHost {
  // Per-host state, so hosts created in tests don't share it.
  const theme = createThemeController(env, config);
  const resolveContext = createContextResolver(() => config.context, {
    env,
    getColorMode: () => theme.getColorMode(),
  });
  const stubs = createStubOps(config.stubs);
  const modals = createModalHost(env);
  const flags = createFlagHost(env);
  const opLog = createOpLog();
  const warnedModalIds = new Set<string>();
  let navigationToasts = 0;
  // Relative URLs and NavigationLocations don't leave the page offline.
  const notifyNavigation = (message: string) => {
    flags.show({
      id: `forge-offline-nav-${++navigationToasts}`,
      title: message,
      type: "info",
      isAutoDismiss: true,
    });
  };
  const ops: OfflineOpTable = {
    ...createViewOps(env),
    ...createRouterOps(env, resolveContext, notifyNavigation),
    ...createEventBus(),
    ...stubs.ops,
  };

  // Latency and failure injection, changeable at runtime (knobs.ts).
  const knobs = createKnobController(config.knobs);

  // REST routes, latency and failure injection (router.ts).
  const fetchProduct = createRouter(config.routes, {
    context: config.context,
    getKnobs: () => knobs.get(),
  });

  // TODO: wrap the result as { body, metadata } when `metadata` is passed (§2.2).
  const invoke = createOfflineInvoke({
    resolvers: config.resolvers,
    // URL overrides (?ctx.*, ?accountId=) reach the resolvers too.
    getContext: () => resolveContext(),
    resolverContext: config.resolverContext,
    isFailing: (key) => knobs.get().invokeFailures.includes(key),
  });

  // Ops from a modal frame's proxy host (frame.ts) that act on that modal.
  const callFromModal = async (
    op: string,
    payload: unknown,
    { modalId }: OfflineFrame
  ): Promise<{ handled: boolean; result?: unknown }> => {
    switch (op) {
      case "getContext": {
        const context = resolveContext();
        if (!modals.has(modalId)) {
          if (!warnedModalIds.has(modalId)) {
            warnedModalIds.add(modalId);
            logger.warn(
              `getContext from unknown modal "${modalId}"; returning the main context`
            );
          }
          return { handled: true, result: context };
        }
        const extension =
          typeof context.extension === "object" && context.extension !== null
            ? context.extension
            : {};
        return {
          handled: true,
          result: {
            ...context,
            extension: { ...extension, modal: modals.contextOf(modalId) },
          },
        };
      }
      case "close":
      case "submit":
        return { handled: true, result: await modals.close(modalId, payload) };
      case "onClose":
        return {
          handled: true,
          result: modals.addOnCloseHook(modalId, payload),
        };
      case "on":
      case "onPublic": {
        // Unsubscribed when the modal closes, so a dead frame stops listening.
        const subscribe = ops[op];
        if (!subscribe) {
          throw new Error(`[forge-offline] Unsupported bridge op "${op}"`);
        }
        const subscription = await subscribe(payload);
        modals.trackSubscription(modalId, subscription);
        return { handled: true, result: subscription };
      }
      case "changeWindowTitle":
        modals.setTitle(modalId, String(payload));
        return { handled: true, result: undefined };
      case "getFrameId":
        return { handled: true, result: `forge-offline-${modalId}` };
      default:
        return { handled: false };
    }
  };

  const dispatch = async (
    op: string,
    payload?: unknown,
    frame?: OfflineFrame
  ): Promise<unknown> => {
    if (frame) {
      const { handled, result } = await callFromModal(op, payload, frame);
      if (handled) return result;
    }
    switch (op) {
      case "fetchProduct":
        return fetchProduct(payload as FetchProductPayload);
      case "invoke":
        return invoke(payload as InvokePayload);
      case "getContext":
        // A fresh copy each call, so the app can't mutate the config.
        return resolveContext();
      case "enableTheming":
        await theme.enable();
        return undefined;
      case "openModal":
        try {
          return modals.open(payload);
        } catch (error) {
          // The bridge turns any rejection into "Unable to open modal.".
          logger.error("Opening a modal failed", error);
          throw error;
        }
      case "showFlag":
        // Never rejects: the bridge doesn't await showFlag.
        return flags.show(payload);
      case "closeFlag":
        return flags.close(payload);
      default:
        // openPanel/closePanel, fetchRemote, trackObjectStoreAction and
        // __permission__* are not in `ops` yet.
        if (Object.prototype.hasOwnProperty.call(ops, op)) {
          const handler = ops[op];
          if (handler) return handler(payload);
        }
        throw new Error(`[forge-offline] Unsupported bridge op "${op}"`);
    }
  };

  // Every op is recorded in the op log once it settles (§3.11).
  const callBridge = async (
    op: string,
    payload?: unknown,
    frame?: OfflineFrame
  ) => {
    const base = {
      op,
      summary: summarizeOp(op, payload),
      ...(frame ? { modalId: frame.modalId } : {}),
    };
    let result: unknown;
    try {
      result = await dispatch(op, payload, frame);
    } catch (error) {
      opLog.record({
        ...base,
        at: Date.now(),
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    const status =
      op === "fetchProduct"
        ? (result as HostFetchResult | undefined)?.status
        : undefined;
    opLog.record({
      ...base,
      at: Date.now(),
      ...(typeof status === "number"
        ? { ok: status < 400, status }
        : { ok: true }),
    });
    return result;
  };

  return {
    callBridge,
    theme,
    metrics: stubs.metrics,
    modals: { requestEscape: (modalId) => modals.requestEscape(modalId) },
    opLog,
    flags,
    knobs,
    // Failures, like the theme, are configuration rather than recorded state,
    // so they survive reset(); knobs.clearFailures() clears them.
    reset: () => {
      flags.clear();
      opLog.clear();
      offlineHooks().navigations = [];
    },
  };
}

/** What `installOfflineHost` reads to detect (and serve) a modal frame. */
type InstallEnv = Pick<
  OfflineEnv,
  | "search"
  | "parent"
  | "hash"
  | "setHash"
  | "reload"
  | "document"
  | "href"
  | "assign"
>;

/** Options for `installOfflineHost`. */
export type InstallOfflineHostOptions = {
  /**
   * Mount the dev toolbar (toolbar.ts) in the top frame. Default `true`;
   * `?offlineToolbar=0` also hides it.
   */
  toolbar?: boolean;
};

// The mounted dev toolbar, so a re-install replaces it rather than adding one.
let mountedToolbar: { unmount(): void } | undefined;

type BridgeGlobal = typeof globalThis & {
  __bridge?: { callBridge: OfflineHost["callBridge"] };
  __forgeOfflineHost?: OfflineHost;
  __forgeOffline?: Record<string, unknown>;
};

/**
 * Installs `host` as the Forge host, i.e. `globalThis.__bridge`.
 *
 * @forge/bridge captures `__bridge.callBridge` once, when it's first
 * evaluated, so `__bridge.callBridge` is a stable function that delegates to
 * whichever host was installed last. Re-installing swaps behaviour even after
 * the bridge has loaded.
 *
 * In a modal frame (`?forgeOfflineFrame=modal`, opened by the parent page's
 * host), it installs a proxy to the parent's host instead (frame.ts), and
 * `host` goes unused. `env` defaults to the real browser; tests inject one.
 *
 * In the top frame it also mounts the dev toolbar, unless
 * `options.toolbar === false` or the URL has `?offlineToolbar=0`.
 */
export function installOfflineHost(
  host: OfflineHost,
  env?: InstallEnv,
  options: InstallOfflineHostOptions = {}
): void {
  const g = globalThis as BridgeGlobal;
  const browser =
    env ?? (typeof window === "undefined" ? undefined : createBrowserEnv());
  const modalFrame = browser ? detectModalFrame(browser) : undefined;
  const installed =
    browser && modalFrame
      ? createFrameProxyHost(modalFrame.parentHost, modalFrame.modalId, browser)
      : host;
  g.__forgeOfflineHost = installed;
  // Test and console hooks; merged, as other parts of the harness add to it
  // (modal.ts, flags.ts, oplog.ts and navigation.ts republish theirs).
  const existing = g.__forgeOffline ?? {};
  g.__forgeOffline = Object.assign(existing, {
    ready: existing.ready ?? false,
    navigations: existing.navigations ?? [],
    modals: existing.modals ?? [],
    flags: installed.flags?.list() ?? [],
    ops: installed.opLog?.list() ?? [],
    ...(installed.metrics ? { metrics: installed.metrics } : {}),
    setTheme,
    getTheme,
    resetOfflineStorage,
    // Runtime failure injection (knobs.ts); no reload needed.
    setFailures: (rules: string[]) => withKnobs(installed)?.setFailures(rules),
    setInvokeFailures: (keys: string[]) =>
      withKnobs(installed)?.setInvokeFailures(keys),
    clearFailures: () => withKnobs(installed)?.clearFailures(),
    // Clears flags, ops, navigations and the KVS; no reload, and `ready`,
    // `modals`, the theme and injected failures are left alone.
    reset: () => {
      installed.reset?.();
      resetOfflineStorage();
    },
  });
  if (!g.__bridge || !isDelegate(g.__bridge.callBridge)) {
    g.__bridge = { callBridge: delegatingCallBridge };
  }

  mountedToolbar?.unmount();
  mountedToolbar = undefined;
  if (
    options.toolbar !== false &&
    !modalFrame &&
    browser?.document?.body &&
    new URLSearchParams(browser.search()).get("offlineToolbar") !== "0"
  ) {
    mountedToolbar = mountOfflineToolbar(installed, browser);
  }
}

// Warns once (per page) when a failure hook is used on a host without knobs.
let warnedNoKnobs = false;
function withKnobs(host: OfflineHost) {
  if (!host.knobs && !warnedNoKnobs) {
    warnedNoKnobs = true;
    logger.warn("This host has no knobs; failure hooks do nothing");
  }
  return host.knobs;
}

const delegatingCallBridge: OfflineHost["callBridge"] = (op, payload) => {
  const host = (globalThis as BridgeGlobal).__forgeOfflineHost;
  if (!host) {
    return Promise.reject(
      new Error("[forge-offline] No offline host installed")
    );
  }
  return host.callBridge(op, payload);
};

const DELEGATE_MARK = Symbol.for("forge-offline.delegate");
(delegatingCallBridge as unknown as Record<symbol, boolean>)[DELEGATE_MARK] =
  true;

function isDelegate(fn: unknown): boolean {
  return (
    typeof fn === "function" &&
    (fn as unknown as Record<symbol, boolean>)[DELEGATE_MARK] === true
  );
}
