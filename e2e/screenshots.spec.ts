import type { Page } from "@playwright/test";
import { expect, gotoApp, test } from "./fixtures";

// Regenerates the README screenshots in docs/images/. This file is kept out
// of `npm run test:e2e` by playwright.config.ts (it only runs when SCREENSHOTS
// is set, which `npm run screenshots` does), because the output is reviewed by
// eye rather than asserted on. Run it whenever the UI changes and commit the
// PNGs it writes.

const FULL_PREVIEW = "18 issues · 11 to move · 4 rank calls";

const BACKLOG_ACTION = [
  "?ctx.extension.type=jira:backlogAction",
  "ctx.extension.project.id=10000",
  "ctx.extension.project.key=YR",
  "ctx.extension.project.type=software",
  "ctx.extension.board.id=1",
  "ctx.extension.board.type=scrum",
  // The screenshots are for the README, not for debugging the harness.
  "offlineToolbar=0",
].join("&");

test.use({ viewport: { width: 1280, height: 900 } });

async function runDefaultPreset(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(FULL_PREVIEW);
}

/** Screenshots wait for no animation, so a re-run produces the same image. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: `docs/images/${name}.png`,
    animations: "disabled",
  });
}

test("preview", async ({ page }) => {
  await gotoApp(page, "?offlineToolbar=0");
  await runDefaultPreset(page);
  await shoot(page, "preview");
});

test("warnings", async ({ page }) => {
  await gotoApp(page, "?offlineToolbar=0");
  await runDefaultPreset(page);
  // The mock sprint has one inversion, one pulled-up blocker, one broken cycle
  // and one external blocker; the panel starts expanded.
  await expect(
    page.getByRole("button", { name: "Warnings (4)" })
  ).toBeVisible();
  // Start the shot at the panel, so the image is about the warnings rather
  // than a second copy of the preview.
  await page
    .getByTestId("warnings-panel")
    .evaluate((element) => element.scrollIntoView({ block: "start" }));
  await shoot(page, "warnings");
});

test("apply-progress", async ({ page }) => {
  // A slow mock Jira keeps the progress line up long enough to capture it.
  await gotoApp(page, "?offlineLatency=1500&offlineToolbar=0");
  await runDefaultPreset(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-progress")).toHaveText(
    /Ranking… (call 1 of 4|4 rank calls)/
  );
  await shoot(page, "apply-progress");
});

test("backlog-action", async ({ page }) => {
  await gotoApp(page, BACKLOG_ACTION);
  await expect(page.getByText("Board backlog")).toBeVisible();
  // The harness can only mount a modal the app opens itself (the self-modal
  // dev hook), so the action is captured the way Jira would show it.
  await page.evaluate(() => {
    const hook = (
      window as { __youRankerOffline?: { openSelfModal: () => Promise<void> } }
    ).__youRankerOffline;
    if (!hook) throw new Error("the offline dev hook is missing");
    return hook.openSelfModal();
  });
  const modal = page.frameLocator('iframe[data-forge-offline="modal-frame"]');
  await expect(modal.getByTestId("preset-select--control")).toHaveText(
    "Whole backlog"
  );
  await shoot(page, "backlog-action");
});
