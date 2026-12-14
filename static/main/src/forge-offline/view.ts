import {
  createMemoryHistory,
  createPath,
  type History,
  type Location,
} from "history";
import { offlineHooks } from "./env";
import type { OfflineEnv, OfflineOpTable } from "./types";
import { logger } from "./log";

/**
 * A memory history whose route lives in the page's hash, so a reload keeps
 * it. Initial entry: the hash without `#` (default `/`); every change is
 * written back with `env.setHash("#" + path)`.
 *
 * It's a wrapper, not the raw history: @forge/bridge's `createHistory` does
 * `history.listen((location) => { history.location = location })` in strict
 * mode, and history@5's `location` is getter-only, so assigning it would
 * throw inside every `push()`. The v5 listener also gets an `{ action,
 * location }` update, not a location, so that write is ignored here and
 * `location` always reads the memory history's current location.
 */
export function createHashHistory(
  env: Pick<OfflineEnv, "hash" | "setHash">
): History {
  const initial = env.hash().replace(/^#/, "") || "/";
  const memory = createMemoryHistory({ initialEntries: [initial] });
  memory.listen(({ location }) => {
    env.setHash(`#${createPath(location)}`);
  });
  return {
    get action() {
      return memory.action;
    },
    get location(): Location {
      return memory.location;
    },
    set location(_ignored: Location) {
      // See above: the bridge's write is harmless, the getter stays current.
    },
    createHref: (to) => memory.createHref(to),
    push: (to, state) => memory.push(to, state),
    replace: (to, state) => memory.replace(to, state),
    go: (delta) => memory.go(delta),
    back: () => memory.back(),
    forward: () => memory.forward(),
    listen: (listener) => memory.listen(listener),
    block: (blocker) => memory.block(blocker),
  };
}

/**
 * The `view.*` ops for the top frame (the only frame until M10b's modals).
 * `close`, `submit` and `onClose` resolve `false`, so the bridge throws
 * "this resource's view is not closable" like production does outside a modal.
 */
export function createViewOps(
  env: Pick<OfflineEnv, "hash" | "setHash" | "reload" | "document">
): OfflineOpTable {
  return {
    close: () => false,
    submit: () => false,
    onClose: () => false,
    refresh: () => {
      env.reload();
      return true;
    },
    createHistory: () => createHashHistory(env),
    changeWindowTitle: (title) => {
      env.document.title = String(title);
      return undefined;
    },
    emitReadyEvent: () => {
      offlineHooks().ready = true;
      return undefined;
    },
    open: () => {
      logger.log("view.open() (no-op offline)");
      return true;
    },
    getFrameDispatch: () => undefined,
  };
}
