// Shared Playwright fixtures and helpers for the offline-mode e2e tests
// (docs/OFFLINE_MODE.md, "Running and writing e2e tests").
//
// Every test gets a fresh BrowserContext, so the harness's localStorage (its
// KVS fake under `forge-offline:kvs:*`) and the theme start empty. Don't clear
// storage in `page.addInitScript`: init scripts run on every navigation, so
// they would wipe state a test means to keep across a reload. Use
// resetOfflineStorage() for a mid-test wipe instead.
import { test as base, expect, type Page } from "@playwright/test";
import { INITIAL_RANK } from "../static/main/src/offline-fixtures/jira/dataset";

export { expect };

/** One entry of `window.__forgeOffline.ops` (forge-offline/types.ts). */
export type OfflineOp = {
  op: string;
  summary: string;
  at: number;
  modalId?: string;
  ok: boolean;
  status?: number;
  error?: string;
};

/** One entry of `window.__forgeOffline.flags` (forge-offline/flags.ts). */
export type OfflineFlag = {
  id: string;
  title: string;
  type: string;
  shownAt: number;
  closedAt?: number;
};

type OfflineHooks = {
  ops?: OfflineOp[];
  flags?: OfflineFlag[];
  clearFailures?: () => void;
  resetOfflineStorage?: () => void;
};

type Fixtures = {
  /**
   * Page errors and `console.error`s matching one of these don't fail the
   * test. Set it with `test.use({ allowedErrors: [/.../] })` for a test that
   * provokes an error on purpose.
   */
  allowedErrors: RegExp[];
  /** Auto fixture: fails the test on unexpected errors (see below). */
  failOnUnexpectedErrors: void;
};

export const test = base.extend<Fixtures>({
  allowedErrors: [[], { option: true }],
  failOnUnexpectedErrors: [
    async ({ page, allowedErrors }, use) => {
      const problems: string[] = [];
      // Both events cover every frame.
      page.on("pageerror", (error) => {
        problems.push(`pageerror: ${error.message}`);
      });
      page.on("console", (message) => {
        const text = message.text();
        if (message.type() === "error") {
          problems.push(`console.error: ${text}`);
        } else if (
          message.type() === "warning" &&
          text.includes("[forge-offline] No mock")
        ) {
          // An unmocked endpoint: add a route in offline-fixtures/routes.ts.
          problems.push(`unmocked route: ${text}`);
        }
        // Other warnings are ignored on purpose, e.g. Atlaskit's "An error has
        // occurred checking the feature gate … analytics-next-use-modern-
        // context_jira", which is benign outside a real Jira.
      });

      await use();

      const unexpected = problems.filter(
        (problem) => !allowedErrors.some((pattern) => pattern.test(problem))
      );
      expect(unexpected, "unexpected page errors or console errors").toEqual(
        []
      );
    },
    { auto: true },
  ],
});

/**
 * Opens the app (with an optional query string such as `?theme=dark`) and
 * waits for the app's own readiness anchor `data-testid="you-ranker-app"`.
 * `window.__forgeOffline.ready` isn't usable: the app never calls
 * `view.emitReadyEvent()`. A heading isn't usable either: the page title comes
 * from Forge's `manifest.yml`, not from the app.
 */
export async function gotoApp(page: Page, query = ""): Promise<void> {
  await page.goto(`/${query}`);
  await waitForApp(page);
}

/**
 * After a reload: waits for the app's own readiness anchor
 * `data-testid="you-ranker-app"`. See `gotoApp` for why neither
 * `window.__forgeOffline.ready` nor a heading works.
 */
export async function waitForApp(page: Page): Promise<void> {
  await expect(page.getByTestId("you-ranker-app")).toBeVisible();
}

/** A copy of `window.__forgeOffline.ops` (the last 50 bridge ops). */
export async function offlineOps(page: Page): Promise<OfflineOp[]> {
  return page.evaluate(() => {
    const hooks = (window as { __forgeOffline?: OfflineHooks }).__forgeOffline;
    return [...(hooks?.ops ?? [])];
  });
}

/** A copy of `window.__forgeOffline.flags` (every flag shown, in order). */
export async function offlineFlags(page: Page): Promise<OfflineFlag[]> {
  return page.evaluate(() => {
    const hooks = (window as { __forgeOffline?: OfflineHooks }).__forgeOffline;
    return [...(hooks?.flags ?? [])];
  });
}

/** Drops every injected REST and invoke failure. */
export async function clearFailures(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hooks = (window as { __forgeOffline?: OfflineHooks }).__forgeOffline;
    if (!hooks?.clearFailures) {
      throw new Error("window.__forgeOffline.clearFailures is missing");
    }
    hooks.clearFailures();
  });
}

/**
 * Wipes the harness's KVS fake (localStorage `forge-offline:kvs:*`) without a
 * reload; reload afterwards to start from a clean state.
 */
export async function resetOfflineStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hooks = (window as { __forgeOffline?: OfflineHooks }).__forgeOffline;
    if (!hooks?.resetOfflineStorage) {
      throw new Error("window.__forgeOffline.resetOfflineStorage is missing");
    }
    hooks.resetOfflineStorage();
  });
}

/**
 * Swaps two issue keys in the mock Jira's stored rank order (re-read on every
 * request, so no reload is needed) — e.g. to make a preview go stale. The
 * order is only written to localStorage once something ranks, so a missing
 * entry starts from the dataset's INITIAL_RANK.
 */
export async function swapMockRankKeys(
  page: Page,
  a: string,
  b: string
): Promise<void> {
  await page.evaluate(
    ({ ka, kb, initial }) => {
      const key = "forge-offline:kvs:you-ranker:mock-jira";
      const raw = window.localStorage.getItem(key);
      const parsed =
        raw === null
          ? { version: 1 as const, order: initial }
          : (JSON.parse(raw) as { version: number; order: string[] });
      const order = [...parsed.order];
      const ia = order.indexOf(ka);
      const ib = order.indexOf(kb);
      if (ia === -1 || ib === -1) {
        throw new Error(`key not in the mock order: ${ka} / ${kb}`);
      }
      order[ia] = kb;
      order[ib] = ka;
      window.localStorage.setItem(key, JSON.stringify({ version: 1, order }));
    },
    { ka: a, kb: b, initial: INITIAL_RANK }
  );
}
