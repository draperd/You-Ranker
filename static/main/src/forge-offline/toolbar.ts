// The offline dev toolbar (docs/OFFLINE_MODE.md §3.7, §3.11): a small panel in
// the top frame's bottom-right corner, collapsed by default, with a theme
// switch, context edits (URL params + reload), a storage reset and the recent
// bridge ops. Plain DOM with inline styles and `--ds-*` tokens, like modal.ts.

import { getOverlayRoot, removeOverlayRootIfEmpty } from "./overlay";
import { resetOfflineStorage } from "./resolvers";
import type {
  OfflineColorMode,
  OfflineEnv,
  OfflineHost,
  OfflineOpRecord,
} from "./types";
import { logger } from "./log";

/** sessionStorage key remembering whether the toolbar is expanded. */
export const TOOLBAR_OPEN_KEY = "forge-offline:toolbar-open";

/** The context fields the toolbar edits, as URL params (see context.ts). */
const CONTEXT_FIELDS: ReadonlyArray<{
  param: string;
  label: string;
  placeholder: string;
}> = [
  {
    param: "ctx.extension.project.id",
    label: "Project id",
    placeholder: "e.g. 10001",
  },
  { param: "locale", label: "Locale", placeholder: "e.g. fr-FR" },
  { param: "accountId", label: "Account id", placeholder: "e.g. 5b10a2844c" },
];

const THEMES: readonly OfflineColorMode[] = ["light", "dark", "auto"];

type ToolbarEnv = Pick<
  OfflineEnv,
  "document" | "search" | "href" | "assign" | "reload"
>;

/** Dependencies the toolbar's buttons call (injectable for tests). */
export type OfflineToolbarDeps = {
  /** "Reset storage"; defaults to `resetOfflineStorage`. */
  resetStorage?: () => void;
};

function readOpen(env: ToolbarEnv): boolean {
  try {
    return (
      env.document.defaultView?.sessionStorage.getItem(TOOLBAR_OPEN_KEY) === "1"
    );
  } catch {
    return false;
  }
}

function writeOpen(env: ToolbarEnv, open: boolean): void {
  try {
    env.document.defaultView?.sessionStorage.setItem(
      TOOLBAR_OPEN_KEY,
      open ? "1" : "0"
    );
  } catch {
    // Storage may be unavailable; the toolbar still toggles.
  }
}

const BUTTON_STYLE = {
  font: "inherit",
  padding: "2px 8px",
  borderRadius: "3px",
  border: "1px solid var(--ds-border, #091e4224)",
  background: "var(--ds-background-neutral, #091e420f)",
  color: "var(--ds-text, #172b4d)",
  cursor: "pointer",
};

const INPUT_STYLE = {
  font: "inherit",
  padding: "2px 4px",
  borderRadius: "3px",
  border: "1px solid var(--ds-border-input, #8590a2)",
  background: "var(--ds-background-input, #ffffff)",
  color: "var(--ds-text, #172b4d)",
  minWidth: "0",
};

/** One line of the op log. */
function describeOp(entry: OfflineOpRecord): string {
  const parts = [entry.op];
  if (entry.summary) parts.push(entry.summary);
  if (entry.modalId) parts.push(`[${entry.modalId}]`);
  if (entry.status !== undefined) parts.push(`→ ${entry.status}`);
  if (entry.error) parts.push(`— ${entry.error}`);
  return parts.join(" ");
}

/**
 * Mounts the dev toolbar for `host` in `env.document`'s overlay root and
 * returns a handle to remove it. Mounting replaces any toolbar already in the
 * document, so there is at most one.
 */
export function mountOfflineToolbar(
  host: OfflineHost,
  env: ToolbarEnv,
  deps: OfflineToolbarDeps = {}
): { unmount(): void } {
  const doc = env.document;
  const resetStorage = deps.resetStorage ?? resetOfflineStorage;
  doc
    .querySelectorAll('[data-forge-offline="toolbar"]')
    .forEach((element) => element.remove());

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    style: Partial<CSSStyleDeclaration> = {},
    text?: string
  ): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    Object.assign(element.style, style);
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const section = el("section", {
    position: "fixed",
    right: "24px",
    bottom: "24px",
    zIndex: "1",
    pointerEvents: "auto",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: "8px",
    font: "12px/16px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    color: "var(--ds-text, #172b4d)",
  });
  section.setAttribute("data-forge-offline", "toolbar");
  section.setAttribute("aria-label", "Forge offline toolbar");

  const toggle = el(
    "button",
    {
      ...BUTTON_STYLE,
      background: "var(--ds-surface-overlay, #ffffff)",
      boxShadow:
        "var(--ds-shadow-overlay, 0 8px 12px rgba(9, 30, 66, 0.15), 0 0 1px rgba(9, 30, 66, 0.31))",
    },
    "Offline"
  );
  toggle.type = "button";
  toggle.setAttribute("data-forge-offline", "toolbar-toggle");

  let panel: HTMLElement | undefined;
  let opList: HTMLOListElement | undefined;
  // Subscriptions of the expanded panel, undone when it collapses.
  let cleanups: Array<() => void> = [];
  const runCleanups = () => {
    cleanups.forEach((cleanup) => cleanup());
    cleanups = [];
  };

  const renderOps = () => {
    if (!opList) return;
    const entries = host.opLog?.list() ?? [];
    opList.replaceChildren();
    if (entries.length === 0) {
      opList.appendChild(el("li", { opacity: "0.7" }, "No ops yet"));
      return;
    }
    for (const entry of [...entries].reverse()) {
      const failed = entry.ok === false;
      const item = el(
        "li",
        {
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          color: failed ? "var(--ds-text-danger, #ae2e24)" : "",
        },
        `${failed ? "✕ " : ""}${describeOp(entry)}`
      );
      item.title = item.textContent ?? "";
      if (failed) item.setAttribute("data-status", "error");
      opList.appendChild(item);
    }
  };

  const buildThemeRow = (): HTMLElement => {
    const row = el("div", {
      display: "flex",
      gap: "8px",
      alignItems: "center",
    });
    const label = el("span", {}, "Theme");
    const select = el("select", INPUT_STYLE);
    select.setAttribute("aria-label", "Theme");
    for (const mode of THEMES) {
      const option = el("option", {}, mode);
      option.value = mode;
      select.appendChild(option);
    }
    const theme = host.theme;
    if (theme) {
      select.value = theme.getTheme();
      // e.g. window.__forgeOffline.setTheme() from the console.
      cleanups.push(
        theme.onThemeChange((mode) => {
          select.value = mode;
        })
      );
    } else {
      select.disabled = true;
    }
    select.addEventListener("change", () => {
      const mode = select.value as OfflineColorMode;
      logger.log(`Theme: ${mode}`);
      theme?.setTheme(mode).catch((error) => {
        logger.error("Switching the theme failed", error);
      });
    });
    row.append(label, select);
    return row;
  };

  const buildContextRows = (): HTMLElement => {
    const fieldset = el("fieldset", {
      display: "grid",
      gridTemplateColumns: "auto 1fr",
      gap: "4px 8px",
      alignItems: "center",
      margin: "0",
      padding: "8px",
      border: "1px solid var(--ds-border, #091e4224)",
      borderRadius: "3px",
    });
    fieldset.appendChild(el("legend", { padding: "0 4px" }, "Context"));
    const params = new URLSearchParams(env.search());
    const inputs = CONTEXT_FIELDS.map(({ param, label, placeholder }) => {
      const id = `forge-offline-toolbar-${param.replace(/\W/g, "-")}`;
      const labelElement = el("label", {}, label);
      labelElement.htmlFor = id;
      const input = el("input", INPUT_STYLE);
      input.id = id;
      input.name = param;
      input.placeholder = placeholder;
      input.value = params.get(param) ?? "";
      fieldset.append(labelElement, input);
      return { param, input };
    });
    const apply = el("button", { ...BUTTON_STYLE, gridColumn: "1 / -1" });
    apply.type = "button";
    apply.textContent = "Apply & reload";
    apply.addEventListener("click", () => {
      const url = new URL(env.href());
      for (const { param, input } of inputs) {
        const value = input.value.trim();
        if (value) url.searchParams.set(param, value);
        else url.searchParams.delete(param);
      }
      env.assign(url.toString());
    });
    fieldset.appendChild(apply);
    return fieldset;
  };

  const buildPanel = (): HTMLElement => {
    const box = el("div", {
      display: "flex",
      flexDirection: "column",
      gap: "8px",
      boxSizing: "border-box",
      width: "360px",
      maxWidth: "calc(100vw - 48px)",
      maxHeight: "calc(100vh - 96px)",
      overflow: "auto",
      padding: "12px",
      borderRadius: "3px",
      background: "var(--ds-surface-overlay, #ffffff)",
      boxShadow:
        "var(--ds-shadow-overlay, 0 8px 12px rgba(9, 30, 66, 0.15), 0 0 1px rgba(9, 30, 66, 0.31))",
    });
    box.setAttribute("data-forge-offline", "toolbar-panel");

    const reset = el("button", BUTTON_STYLE, "Reset storage");
    reset.type = "button";
    reset.addEventListener("click", () => {
      try {
        resetStorage();
      } catch (error) {
        logger.error("Resetting storage failed", error);
      }
      env.reload();
    });
    const resetRow = el("div");
    resetRow.appendChild(reset);

    const opsHeader = el("div", {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
    });
    opsHeader.appendChild(el("strong", {}, "Recent bridge ops"));
    const clear = el("button", BUTTON_STYLE, "Clear");
    clear.type = "button";
    clear.addEventListener("click", () => host.opLog?.clear());
    opsHeader.appendChild(clear);

    opList = el("ol", {
      margin: "0",
      padding: "0",
      listStyle: "none",
      maxHeight: "200px",
      overflow: "auto",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    });
    opList.setAttribute("aria-label", "Recent bridge ops");
    renderOps();
    const unsubscribeOps = host.opLog?.subscribe(renderOps);
    if (unsubscribeOps) cleanups.push(unsubscribeOps);

    box.append(
      buildThemeRow(),
      buildContextRows(),
      resetRow,
      opsHeader,
      opList
    );
    return box;
  };

  const setOpen = (open: boolean) => {
    toggle.setAttribute("aria-expanded", String(open));
    if (open && !panel) {
      panel = buildPanel();
      section.insertBefore(panel, toggle);
    } else if (!open && panel) {
      runCleanups();
      panel.remove();
      panel = undefined;
      opList = undefined;
    }
  };

  toggle.addEventListener("click", () => {
    const open = !panel;
    setOpen(open);
    writeOpen(env, open);
  });

  section.appendChild(toggle);
  setOpen(readOpen(env));
  getOverlayRoot(doc).appendChild(section);

  return {
    unmount: () => {
      runCleanups();
      section.remove();
      removeOverlayRootIfEmpty(doc);
    },
  };
}
