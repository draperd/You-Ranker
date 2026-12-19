// The pre-apply snapshot (Y07): the JQL and the baseline order that an apply
// is about to change, kept in memory by useApply AND in sessionStorage (via
// the app's namespaced storage), so a reload keeps Undo available but a new
// browser session doesn't. Undo = planMoves(currentOrder, snapshot.before).
import {
  createNamespacedStorage,
  type StorageLike,
} from "../storage/namespacedStorage";

/** The logical key inside the namespaced sessionStorage. */
export const UNDO_SNAPSHOT_KEY = "undo_snapshot";

/** The stored snapshot. `version` guards old shapes. */
export interface UndoSnapshot {
  version: 1;
  jql: string;
  /** The baseline (pre-apply) order of the ranked issue keys. */
  before: string[];
}

export interface UndoSnapshotStore {
  /** The stored snapshot, or undefined when missing or corrupt. */
  get(): UndoSnapshot | undefined;
  set(snapshot: UndoSnapshot): void;
  clear(): void;
}

export interface UndoSnapshotStoreOptions {
  /** The Jira site, part of the key prefix. */
  cloudId: string;
  /** The Jira user, part of the key prefix. */
  accountId: string;
  /**
   * The sessionStorage-like backend; null keeps everything in memory. The
   * namespaced storage itself never throws and falls back to memory.
   */
  backend: StorageLike | null;
}

function isUndoSnapshot(value: unknown): value is UndoSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<UndoSnapshot>;
  return (
    v.version === 1 &&
    typeof v.jql === "string" &&
    Array.isArray(v.before) &&
    v.before.every((key) => typeof key === "string")
  );
}

/** The page's sessionStorage, or null where it's missing or throws. */
export function sessionBackend(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The snapshot store over namespaced sessionStorage. Corrupt entries are
 * dropped (never thrown) by the namespaced storage's validation.
 */
export function createUndoSnapshotStore({
  cloudId,
  accountId,
  backend,
}: UndoSnapshotStoreOptions): UndoSnapshotStore {
  const ns = createNamespacedStorage({ backend, cloudId, accountId });
  return {
    get() {
      return ns.getJSON(UNDO_SNAPSHOT_KEY, isUndoSnapshot);
    },
    set(snapshot) {
      ns.setJSON(UNDO_SNAPSHOT_KEY, snapshot);
    },
    clear() {
      ns.remove(UNDO_SNAPSHOT_KEY);
    },
  };
}

/**
 * Whether two key lists hold the same set of keys (order and duplicates
 * aside): the "undo available" rule. Undo is offered while the current issue
 * set equals the snapshot's set.
 */
export function sameIssueSet(
  a: readonly string[],
  b: readonly string[]
): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((key) => set.has(key));
}
