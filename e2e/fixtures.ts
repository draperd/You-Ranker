// Shared Playwright fixtures and helpers for the offline-mode e2e tests
// (docs/OFFLINE_MODE.md, "Running and writing e2e tests").
//
// Every test gets a fresh BrowserContext, so the harness's localStorage (its
// KVS fake under `forge-offline:kvs:*`) and the theme start empty. Don't clear
// storage in `page.addInitScript`: init scripts run on every navigation, so
// they would wipe state a test means to keep across a reload. Use
// resetOfflineStorage() for a mid-test wipe instead.
import { test as base, expect, type Page } from "@playwright/test";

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
 * waits for the "You Ranker" heading. `window.__forgeOffline.ready` isn't
 * usable: the app never calls `view.emitReadyEvent()`.
 */
export async function gotoApp(page: Page, query = ""): Promise<void> {
  await page.goto(`/${query}`);
  await waitForApp(page);
}

/** After a reload: waits for the "You Ranker" heading. */
export async function waitForApp(page: Page): Promise<void> {
  await expect(
    page.getByRole("heading", { name: "You Ranker", exact: true })
  ).toBeVisible();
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
