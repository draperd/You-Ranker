// The top frame's modal host (docs/OFFLINE_MODE.md §3.8). Like production, a
// modal is a second iframe of the same app: `openModal` renders an overlay
// with an iframe of the current URL plus `forgeOfflineFrame=modal&
// forgeOfflineModalId=<id>`. That frame's host proxies its ops back here
// (frame.ts), so `getContext` can add `extension.modal` and `close(payload)`
// can reach the opener's `onClose`. Plain DOM with inline styles.

import { offlineHooks } from "./env";
import { getOverlayRoot, removeOverlayRootIfEmpty } from "./overlay";
import type { OfflineEnv, OfflineModalHandle } from "./types";
import { logger } from "./log";

/** URL param marking a modal frame (`forgeOfflineFrame=modal`). */
export const FRAME_PARAM = "forgeOfflineFrame";
/** URL param carrying the modal frame's id. */
export const MODAL_ID_PARAM = "forgeOfflineModalId";

/** The fields of @forge/bridge's `openModal` payload this host reads. */
export type OpenModalPayload = {
  onClose?: (payload?: unknown) => unknown;
  size?: unknown;
  context?: unknown;
  closeOnEscape?: boolean;
  closeOnOverlayClick?: boolean;
  title?: string;
  icon?: string;
  resource?: string | null;
};

/** An open modal, as listed on `window.__forgeOffline.modals`. */
export type OfflineModalInfo = { id: string; size: unknown; title: string };

type Subscription = { unsubscribe(): void };

type ModalRecord = {
  id: string;
  opts: OpenModalPayload;
  onCloseHooks: Array<() => unknown>;
  subscriptions: Subscription[];
  layer: HTMLElement;
  titleElement?: HTMLElement;
  /** Focused before the modal opened; focused again when it closes. */
  previousFocus: Element | null;
  closing: boolean;
};

/** The modal host's API for host.ts. */
export type ModalHost = OfflineModalHandle & {
  /** The `openModal` op: renders the overlay and resolves `true`. */
  open(payload: unknown): boolean;
  /**
   * `close` / `submit` from the modal's frame: runs its `onClose` hooks,
   * removes the overlay, then calls the opener's `onClose` with a JSON copy
   * of `payload`. Closing an unknown or already-closing modal does nothing.
   * Always resolves `true`.
   */
  close(modalId: string, payload?: unknown): Promise<boolean>;
  /** `view.onClose(fn)` from the modal's frame; `false` if it isn't open. */
  addOnCloseHook(modalId: string, hook: unknown): boolean;
  /** Unsubscribed when the modal closes (event subscriptions of its frame). */
  trackSubscription(modalId: string, subscription: unknown): void;
  /** Whether `modalId` is open. */
  has(modalId: string): boolean;
  /** A JSON copy of the modal's `context` (production serialises it too). */
  contextOf(modalId: string): unknown;
  /** `view.changeWindowTitle` from the modal's frame: updates its title bar. */
  setTitle(modalId: string, title: string): void;
  /** The open modals, oldest first. */
  list(): OfflineModalInfo[];
};

/** Gap between the viewport edge and a max/fullscreen modal, in px. */
const GAP = 24;

type BoxSize = { width: string; height: string; minHeight?: string };

const NEAR_VIEWPORT: BoxSize = {
  width: `calc(100vw - ${2 * GAP}px)`,
  height: `calc(100vh - ${2 * GAP}px)`,
};

// Approximate Atlaskit widths. An iframe can't size itself to its content,
// so each size also gets a height (with a floor that fits a short dialog).
const MEDIUM_SIZE: BoxSize = {
  width: "600px",
  height: "40vh",
  minHeight: "320px",
};
const NAMED_SIZES: Record<string, BoxSize> = {
  small: { width: "400px", height: "20vh", minHeight: "280px" },
  medium: MEDIUM_SIZE,
  large: { width: "800px", height: "70vh", minHeight: "400px" },
  xlarge: { width: "968px", height: "90vh", minHeight: "480px" },
  resizable: { width: "800px", height: "70vh", minHeight: "400px" },
  max: NEAR_VIEWPORT,
  fullscreen: NEAR_VIEWPORT,
};

/** The box size for an `openModal` `size` (the bridge has validated it). */
export function modalBoxSize(size: unknown): BoxSize {
  const named = typeof size === "string" ? NAMED_SIZES[size] : undefined;
  if (named) return named;
  if (typeof size === "object" && size !== null) {
    const { width, height } = size as { width?: unknown; height?: unknown };
    if (typeof width === "string") {
      return {
        width,
        height: typeof height === "string" ? height : "70vh",
      };
    }
  }
  return MEDIUM_SIZE;
}

/** `payload` as plain data, like a payload crossing a real frame boundary. */
function jsonCopy(payload: unknown): unknown {
  return payload === undefined
    ? undefined
    : JSON.parse(JSON.stringify(payload));
}

/** The iframe URL: this page without its hash, plus the frame params. */
export function modalFrameUrl(href: string, modalId: string): string {
  const url = new URL(href);
  // The hash is the opener's route (createHistory); the modal starts fresh.
  url.hash = "";
  url.searchParams.delete(FRAME_PARAM);
  url.searchParams.delete(MODAL_ID_PARAM);
  url.searchParams.set(FRAME_PARAM, "modal");
  url.searchParams.set(MODAL_ID_PARAM, modalId);
  return url.toString();
}

/**
 * Creates a modal host. One per offline host, so hosts created in tests
 * don't share modals.
 */
export function createModalHost(
  env: Pick<OfflineEnv, "document" | "href">
): ModalHost {
  const modals = new Map<string, ModalRecord>();
  let counter = 0;

  const list = (): OfflineModalInfo[] =>
    [...modals.values()].map(({ id, opts }) => ({
      id,
      size: jsonCopy(opts.size ?? "medium"),
      title: opts.title ?? "",
    }));

  // Rewritten on every change: tests may replace `window.__forgeOffline`.
  const publish = () => {
    offlineHooks().modals = list();
  };

  const topmost = (): ModalRecord | undefined =>
    [...modals.values()].filter((m) => !m.closing).pop();

  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const top = topmost();
    if (top) requestEscape(top.id);
  };

  const requestEscape = (modalId: string) => {
    const top = topmost();
    if (!top || top.id !== modalId || top.opts.closeOnEscape === false) return;
    void close(modalId, undefined);
  };

  const render = (
    id: string,
    opts: OpenModalPayload
  ): Pick<ModalRecord, "layer" | "titleElement"> => {
    const doc = env.document;
    const box = modalBoxSize(opts.size);

    // The layer is the backdrop; the dialog sits centred on it.
    const layer = doc.createElement("div");
    layer.setAttribute("data-forge-offline", "modal-backdrop");
    layer.setAttribute("data-forge-offline-modal-id", id);
    Object.assign(layer.style, {
      position: "fixed",
      top: "0",
      right: "0",
      bottom: "0",
      left: "0",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "var(--ds-blanket, rgba(9, 30, 66, 0.54))",
      pointerEvents: "auto",
    });
    layer.addEventListener("click", (event) => {
      if (event.target !== layer || opts.closeOnOverlayClick === false) return;
      void close(id, undefined);
    });

    const dialog = doc.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("data-forge-offline", "modal");
    Object.assign(dialog.style, {
      display: "flex",
      flexDirection: "column",
      boxSizing: "border-box",
      width: box.width,
      height: box.height,
      minHeight: box.minHeight ?? "",
      maxWidth: `calc(100vw - ${2 * GAP}px)`,
      maxHeight: `calc(100vh - ${2 * GAP}px)`,
      overflow: "hidden",
      borderRadius: "3px",
      background: "var(--ds-surface-overlay, #ffffff)",
      boxShadow:
        "var(--ds-shadow-overlay, 0 8px 12px rgba(9, 30, 66, 0.15), 0 0 1px rgba(9, 30, 66, 0.31))",
    });

    const title = opts.title ?? "";
    let titleElement: HTMLElement | undefined;
    if (title) {
      const heading = doc.createElement("h2");
      heading.id = `forge-offline-${id}-title`;
      heading.textContent = title;
      Object.assign(heading.style, {
        margin: "0",
        padding: "16px 24px 8px",
        fontSize: "20px",
        fontWeight: "500",
        color: "var(--ds-text, #172b4d)",
        flex: "0 0 auto",
      });
      dialog.setAttribute("aria-labelledby", heading.id);
      dialog.appendChild(heading);
      titleElement = heading;
    } else {
      dialog.setAttribute("aria-label", "Modal");
    }

    const iframe = doc.createElement("iframe");
    iframe.src = modalFrameUrl(env.href(), id);
    iframe.title = title || "Modal";
    iframe.setAttribute("data-forge-offline", "modal-frame");
    Object.assign(iframe.style, {
      width: "100%",
      height: "100%",
      border: "0",
      flex: "1 1 auto",
      display: "block",
    });
    dialog.appendChild(iframe);

    layer.appendChild(dialog);
    getOverlayRoot(doc).appendChild(layer);
    iframe.focus();
    return { layer, titleElement };
  };

  const open = (payload: unknown): boolean => {
    const opts = { ...((payload ?? {}) as OpenModalPayload) };
    const id = `modal-${++counter}`;
    const previousFocus = env.document.activeElement;
    if (modals.size === 0) {
      env.document.addEventListener("keydown", onDocumentKeyDown);
    }
    modals.set(id, {
      id,
      opts,
      onCloseHooks: [],
      subscriptions: [],
      previousFocus,
      closing: false,
      ...render(id, opts),
    });
    publish();
    return true;
  };

  const close = async (modalId: string, payload?: unknown) => {
    const record = modals.get(modalId);
    // Already closed or closing (e.g. StrictMode running an effect twice).
    if (!record || record.closing) return true;
    record.closing = true;

    for (const hook of record.onCloseHooks) {
      try {
        await hook();
      } catch (error) {
        logger.error(`A view.onClose hook of ${modalId} threw`, error);
      }
    }
    for (const subscription of record.subscriptions) {
      try {
        subscription.unsubscribe();
      } catch {
        // The subscription's frame is gone; nothing to undo.
      }
    }

    record.layer.remove();
    modals.delete(modalId);
    const doc = env.document;
    if (modals.size === 0) {
      doc.removeEventListener("keydown", onDocumentKeyDown);
    }
    removeOverlayRootIfEmpty(doc);
    const previous = record.previousFocus as HTMLElement | null;
    if (previous?.isConnected && typeof previous.focus === "function") {
      previous.focus();
    }
    publish();

    try {
      await record.opts.onClose?.(jsonCopy(payload));
    } catch (error) {
      logger.error(`The onClose of ${modalId}'s opener threw`, error);
    }
    return true;
  };

  return {
    open,
    close,
    requestEscape,
    addOnCloseHook: (modalId, hook) => {
      const record = modals.get(modalId);
      if (!record || record.closing || typeof hook !== "function") {
        return false;
      }
      record.onCloseHooks.push(hook as () => unknown);
      return true;
    },
    trackSubscription: (modalId, subscription) => {
      const record = modals.get(modalId);
      const sub = subscription as Subscription | undefined;
      if (typeof sub?.unsubscribe !== "function") return;
      if (record) {
        record.subscriptions.push(sub);
      } else {
        // The modal already closed: don't let a dead frame keep listening.
        sub.unsubscribe();
      }
    },
    has: (modalId) => modals.has(modalId),
    contextOf: (modalId) => jsonCopy(modals.get(modalId)?.opts.context ?? {}),
    setTitle: (modalId, title) => {
      const record = modals.get(modalId);
      if (record?.titleElement) record.titleElement.textContent = title;
    },
    list,
  };
}
