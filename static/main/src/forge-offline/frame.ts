// Modal frames (docs/OFFLINE_MODE.md §3.8). A modal is an iframe of the same
// app (modal.ts) whose URL has `forgeOfflineFrame=modal&forgeOfflineModalId=
// <id>`. There, `installOfflineHost` installs a proxy host instead of the
// app's own: ops go to the parent's host with the modal's id, except the ones
// that must act on this frame's own document.

import { setGlobalTheme } from "@atlaskit/tokens/set-global-theme";
import { FRAME_PARAM, MODAL_ID_PARAM } from "./modal";
import type { OfflineColorMode, OfflineEnv, OfflineHost } from "./types";
import { createViewOps } from "./view";
import { logger } from "./log";

/** This frame is modal `modalId`, served by `parentHost`. */
export type ModalFrame = { modalId: string; parentHost: OfflineHost };

/**
 * Whether this page is a modal frame: the URL has `forgeOfflineFrame=modal`
 * and a modal id, and a same-origin parent window has an offline host. If
 * the params are there but no parent host is reachable, warns and returns
 * `undefined` (the page then runs as a top frame).
 */
export function detectModalFrame(
  env: Pick<OfflineEnv, "search" | "parent">
): ModalFrame | undefined {
  const params = new URLSearchParams(env.search());
  if (params.get(FRAME_PARAM) !== "modal") return undefined;
  const modalId = params.get(MODAL_ID_PARAM);
  const parentHost = readParentHost(env);
  if (!modalId || !parentHost) {
    logger.warn(
      "This looks like a modal frame, but no parent offline host is reachable; running as a top frame"
    );
    return undefined;
  }
  return { modalId, parentHost };
}

function readParentHost(
  env: Pick<OfflineEnv, "parent">
): OfflineHost | undefined {
  try {
    const parent = env.parent?.() as
      { __forgeOfflineHost?: OfflineHost } | null | undefined;
    const host = parent?.__forgeOfflineHost;
    return typeof host?.callBridge === "function" ? host : undefined;
  } catch {
    // A cross-origin parent throws a SecurityError on property access.
    return undefined;
  }
}

/**
 * The host for a modal frame. It forwards ops to `parentHost` with
 * `{ modalId }` (so `getContext`, `close`, `submit` and `onClose` act on this
 * modal and events share the parent's bus), except:
 * - `enableTheming`: `setGlobalTheme` in this frame with the parent's colour
 *   mode, re-applied whenever the parent's theme changes;
 * - `createHistory`: a memory history in this frame's hash;
 * - `refresh`: reloads this frame.
 *
 * It also asks the parent to close the modal on Escape inside this frame
 * (unless something, e.g. an open select menu, consumed the key).
 */
export function createFrameProxyHost(
  parentHost: OfflineHost,
  modalId: string,
  env: Pick<OfflineEnv, "hash" | "setHash" | "reload" | "document">
): OfflineHost {
  const frame = { modalId };
  const local = createViewOps(env);
  const win = env.document.defaultView;

  // As in theme.ts: setGlobalTheme resolves an unbind function.
  let unbind: (() => void) | undefined;
  let unsubscribeTheme: (() => void) | undefined;
  const applyTheme = async (mode: OfflineColorMode) => {
    const next = await setGlobalTheme({ colorMode: mode });
    unbind?.();
    unbind = next;
  };
  const enableTheming = async () => {
    const theme = parentHost.theme;
    if (theme && !unsubscribeTheme) {
      unsubscribeTheme = theme.onThemeChange((mode) => {
        applyTheme(mode).catch((error) =>
          logger.error("Re-theming a modal failed", error)
        );
      });
    }
    await applyTheme(theme?.getTheme() ?? "light");
  };

  env.document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    parentHost.modals?.requestEscape(modalId);
  });
  // The parent outlives this frame: stop its theme calling into a dead realm.
  win?.addEventListener("pagehide", () => {
    unsubscribeTheme?.();
    unsubscribeTheme = undefined;
  });

  const callBridge: OfflineHost["callBridge"] = async (op, payload) => {
    switch (op) {
      case "enableTheming":
        await enableTheming();
        return undefined;
      case "createHistory":
      case "refresh":
        return local[op]?.(payload);
      default:
        return parentHost.callBridge(op, payload, frame);
    }
  };

  return {
    callBridge,
    // So window.__forgeOffline.setTheme in a modal drives the shared theme.
    theme: parentHost.theme,
    metrics: parentHost.metrics,
    // So window.__forgeOffline.reset()/.ops/.flags work from a modal too.
    reset: parentHost.reset,
    opLog: parentHost.opLog,
    flags: parentHost.flags,
    // So window.__forgeOffline.setFailures()/... act on the parent's host.
    knobs: parentHost.knobs,
  };
}
