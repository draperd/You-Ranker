// The recent bridge ops (docs/OFFLINE_MODE.md §3.11): a ring buffer the host
// records every `callBridge` into, shown by the dev toolbar (toolbar.ts) and
// published on `window.__forgeOffline.ops`.

import { offlineHooks } from "./env";
import type { OfflineOpLog, OfflineOpRecord } from "./types";
import { logger } from "./log";

/** How many ops the log keeps by default. */
export const OP_LOG_LIMIT = 50;

const SUMMARY_MAX = 120;

function truncate(text: string): string {
  return text.length > SUMMARY_MAX
    ? `${text.slice(0, SUMMARY_MAX - 1)}…`
    : text;
}

function asRecord(payload: unknown): Record<string, unknown> {
  return typeof payload === "object" && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(value);
  }
}

/**
 * A short, human-readable description of a bridge op's payload, e.g.
 * `GET /rest/agile/1.0/board` for `fetchProduct` or the function key for
 * `invoke`. `""` for ops without a useful summary. At most ~120 chars.
 */
export function summarizeOp(op: string, payload: unknown): string {
  const p = asRecord(payload);
  switch (op) {
    case "fetchProduct": {
      const init = asRecord(p.fetchRequestInit);
      const method =
        typeof init.method === "string" ? init.method.toUpperCase() : "GET";
      const product =
        typeof p.product === "string" && p.product !== "jira"
          ? ` (${p.product})`
          : "";
      return truncate(`${method} ${String(p.restPath ?? "")}${product}`);
    }
    case "invoke":
      return truncate(String(p.functionKey ?? ""));
    case "navigate":
      return truncate(typeof p.url === "string" ? p.url : safeJson(payload));
    case "showFlag":
    case "closeFlag": {
      const id = p.id === undefined ? "" : String(p.id);
      const title = typeof p.title === "string" ? p.title : "";
      return truncate([id, title].filter(Boolean).join(" "));
    }
    case "openModal": {
      const label =
        typeof p.title === "string" && p.title
          ? p.title
          : typeof p.resource === "string"
            ? p.resource
            : "";
      return truncate(label);
    }
    default:
      return "";
  }
}

/**
 * Creates an op log keeping the last `limit` ops. One per host, so hosts
 * created in tests don't share it.
 */
export function createOpLog(limit = OP_LOG_LIMIT): OfflineOpLog {
  let entries: OfflineOpRecord[] = [];
  const listeners = new Set<() => void>();

  const list = () => entries.map((entry) => ({ ...entry }));

  // Rewritten on every change: tests may replace `window.__forgeOffline`.
  const changed = () => {
    offlineHooks().ops = list();
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        logger.error("An op log listener threw", error);
      }
    }
  };

  return {
    record: (entry) => {
      entries.push({ ...entry });
      if (entries.length > limit) entries = entries.slice(-limit);
      changed();
    },
    list,
    clear: () => {
      entries = [];
      changed();
    },
    subscribe: (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
  };
}
