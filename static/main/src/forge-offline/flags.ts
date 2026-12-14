// Flags (docs/OFFLINE_MODE.md §2.2, §3.9): `showFlag` / `closeFlag` render
// toasts in a stack in the bottom-left corner of the top document's overlay
// root (a modal frame's flags are forwarded here by its proxy host). Plain DOM
// with inline styles and `--ds-*` tokens, so a theme switch re-themes them.

import { offlineHooks } from "./env";
import { getOverlayRoot, removeOverlayRootIfEmpty } from "./overlay";
import type { OfflineEnv, OfflineFlagHost, OfflineFlagRecord } from "./types";
import { logger } from "./log";

/** How long an `isAutoDismiss` flag stays up, in ms. */
export const FLAG_AUTO_DISMISS_MS = 8000;

type FlagKind = OfflineFlagRecord["type"];

const KINDS: readonly FlagKind[] = ["info", "success", "warning", "error"];

/** The fields of @forge/bridge's `showFlag` options this host reads. */
type ShowFlagPayload = {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  type?: unknown;
  appearance?: unknown;
  actions?: Array<{ text?: unknown; onClick?: unknown }>;
  isAutoDismiss?: unknown;
};

const ICONS: Record<FlagKind, { glyph: string; color: string }> = {
  info: { glyph: "ℹ", color: "var(--ds-icon-information, #0c66e4)" },
  success: { glyph: "✓", color: "var(--ds-icon-success, #22a06b)" },
  warning: { glyph: "⚠", color: "var(--ds-icon-warning, #e56910)" },
  error: { glyph: "✕", color: "var(--ds-icon-danger, #c9372c)" },
};

// `appearance` makes a bold flag: a filled background with inverse text.
const BOLD: Record<FlagKind, { background: string; color: string }> = {
  info: {
    background: "var(--ds-background-information-bold, #0c66e4)",
    color: "var(--ds-text-inverse, #ffffff)",
  },
  success: {
    background: "var(--ds-background-success-bold, #1f845a)",
    color: "var(--ds-text-inverse, #ffffff)",
  },
  warning: {
    background: "var(--ds-background-warning-bold, #f5cd47)",
    color: "var(--ds-text-warning-inverse, #172b4d)",
  },
  error: {
    background: "var(--ds-background-danger-bold, #c9372c)",
    color: "var(--ds-text-inverse, #ffffff)",
  },
};

function asKind(value: unknown): FlagKind | undefined {
  return KINDS.includes(value as FlagKind) ? (value as FlagKind) : undefined;
}

type ActiveFlag = {
  element: HTMLElement;
  record: OfflineFlagRecord;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * Creates a flag host. One per offline host, so hosts created in tests don't
 * share flags. Neither `show` nor `close` throws: the bridge doesn't await
 * `showFlag`, so a rejection would go unhandled.
 */
export function createFlagHost(
  env: Pick<OfflineEnv, "document">
): OfflineFlagHost {
  const active = new Map<string, ActiveFlag>();
  let history: OfflineFlagRecord[] = [];
  let stack: HTMLElement | undefined;
  let counter = 0;

  const list = () => history.map((record) => ({ ...record }));

  // Rewritten on every change: tests may replace `window.__forgeOffline`.
  const publish = () => {
    offlineHooks().flags = list();
  };

  const getStack = (): HTMLElement => {
    const doc = env.document;
    if (stack?.isConnected) return stack;
    stack = doc.createElement("div");
    stack.setAttribute("data-forge-offline", "flags");
    Object.assign(stack.style, {
      position: "fixed",
      left: "24px",
      bottom: "24px",
      display: "flex",
      flexDirection: "column-reverse",
      gap: "8px",
      zIndex: "2",
      pointerEvents: "none",
    });
    getOverlayRoot(doc).appendChild(stack);
    return stack;
  };

  const removeStackIfEmpty = () => {
    if (stack && stack.childElementCount === 0) {
      stack.remove();
      stack = undefined;
    }
    removeOverlayRootIfEmpty(env.document);
  };

  /** Takes the flag down without touching the stack container. */
  const detach = (id: string): boolean => {
    const flag = active.get(id);
    if (!flag) return false;
    if (flag.timer !== undefined) clearTimeout(flag.timer);
    flag.record.closedAt = Date.now();
    flag.element.remove();
    active.delete(id);
    return true;
  };

  const remove = (id: string): boolean => {
    const removed = detach(id);
    if (removed) {
      removeStackIfEmpty();
      publish();
    }
    return removed;
  };

  const render = (
    id: string,
    kind: FlagKind,
    bold: boolean,
    opts: ShowFlagPayload
  ): HTMLElement => {
    const doc = env.document;
    const toast = doc.createElement("div");
    toast.setAttribute("data-forge-offline", "flag");
    toast.setAttribute("data-forge-offline-flag-id", id);
    toast.setAttribute("data-flag-type", kind);
    toast.setAttribute(
      "role",
      kind === "warning" || kind === "error" ? "alert" : "status"
    );
    const colors = bold
      ? BOLD[kind]
      : {
          background: "var(--ds-surface-overlay, #ffffff)",
          color: "var(--ds-text, #172b4d)",
        };
    Object.assign(toast.style, {
      display: "flex",
      alignItems: "flex-start",
      gap: "12px",
      boxSizing: "border-box",
      width: "400px",
      maxWidth: "calc(100vw - 48px)",
      padding: "16px",
      borderRadius: "3px",
      background: colors.background,
      color: colors.color,
      boxShadow:
        "var(--ds-shadow-overlay, 0 8px 12px rgba(9, 30, 66, 0.15), 0 0 1px rgba(9, 30, 66, 0.31))",
      font: "14px/20px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      pointerEvents: "auto",
    });

    const icon = doc.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = ICONS[kind].glyph;
    Object.assign(icon.style, {
      flex: "0 0 auto",
      fontWeight: "700",
      color: bold ? colors.color : ICONS[kind].color,
    });
    toast.appendChild(icon);

    const body = doc.createElement("div");
    Object.assign(body.style, { flex: "1 1 auto", minWidth: "0" });
    const title = typeof opts.title === "string" ? opts.title : "";
    if (title) {
      const strong = doc.createElement("strong");
      strong.textContent = title;
      strong.style.display = "block";
      body.appendChild(strong);
    }
    if (opts.description !== undefined && opts.description !== null) {
      const description = doc.createElement("div");
      description.setAttribute("data-forge-offline", "flag-description");
      // textContent, never innerHTML: the text is the app's, not markup.
      description.textContent = String(opts.description);
      Object.assign(description.style, { marginTop: "4px" });
      body.appendChild(description);
    }
    const actions = Array.isArray(opts.actions) ? opts.actions : [];
    if (actions.length > 0) {
      const row = doc.createElement("div");
      Object.assign(row.style, {
        display: "flex",
        gap: "8px",
        marginTop: "8px",
      });
      for (const action of actions) {
        const button = doc.createElement("button");
        button.type = "button";
        button.textContent = String(action?.text ?? "");
        Object.assign(button.style, {
          background: "none",
          border: "0",
          padding: "0",
          cursor: "pointer",
          font: "inherit",
          color: bold ? "inherit" : "var(--ds-link, #0c66e4)",
          textDecoration: bold ? "underline" : "none",
        });
        button.addEventListener("click", () => {
          try {
            (action.onClick as () => void)();
          } catch (error) {
            // e.g. the function lives in a closed modal's dead realm.
            logger.error(`A flag action of "${id}" threw`, error);
          }
        });
        row.appendChild(button);
      }
      body.appendChild(row);
    }
    toast.appendChild(body);

    const dismiss = doc.createElement("button");
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", "Dismiss");
    dismiss.textContent = "×";
    Object.assign(dismiss.style, {
      flex: "0 0 auto",
      background: "none",
      border: "0",
      padding: "0 4px",
      cursor: "pointer",
      font: "inherit",
      fontSize: "18px",
      lineHeight: "20px",
      color: "inherit",
    });
    dismiss.addEventListener("click", () => {
      remove(id);
    });
    toast.appendChild(dismiss);
    return toast;
  };

  const show = (payload: unknown): boolean => {
    try {
      const opts = { ...((payload ?? {}) as ShowFlagPayload) };
      const id =
        opts.id === undefined || opts.id === null
          ? `forge-offline-flag-${++counter}`
          : String(opts.id);
      const appearance = asKind(opts.appearance);
      const kind = appearance ?? asKind(opts.type) ?? "info";
      const element = render(id, kind, appearance !== undefined, opts);
      const record: OfflineFlagRecord = {
        id,
        title: typeof opts.title === "string" ? opts.title : "",
        type: kind,
        shownAt: Date.now(),
      };

      const previous = active.get(id);
      if (previous) {
        // Same id: replace the toast in place.
        previous.element.replaceWith(element);
        if (previous.timer !== undefined) clearTimeout(previous.timer);
        previous.record.closedAt = Date.now();
        active.delete(id);
      } else {
        getStack().appendChild(element);
      }

      const flag: ActiveFlag = { element, record };
      if (opts.isAutoDismiss) {
        flag.timer = setTimeout(() => remove(id), FLAG_AUTO_DISMISS_MS);
      }
      active.set(id, flag);
      history.push(record);
      publish();
    } catch (error) {
      logger.error("Showing a flag failed", error);
    }
    return true;
  };

  return {
    show,
    close: (payload) => {
      const { id } = (payload ?? {}) as { id?: unknown };
      return id === undefined || id === null ? false : remove(String(id));
    },
    list,
    clear: () => {
      for (const id of [...active.keys()]) detach(id);
      removeStackIfEmpty();
      history = [];
      publish();
    },
  };
}
