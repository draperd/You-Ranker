import type { Page } from "@playwright/test";
import { expect, gotoApp, test, waitForApp } from "./fixtures";

// The Settings panel against the offline mock Jira: the settings are saved in
// the harness's KVS fake, so they survive a reload, and Run uses them. The
// auto fixture fails the test on any console error or unmocked route.

async function openSettings(page: Page) {
  const toggle = page.getByRole("button", { name: "Settings" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

async function choose(page: Page, label: string, option: string) {
  await page.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("edits the settings, keeps them across a reload and runs with them", async ({
  page,
}) => {
  await gotoApp(page);
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My open sprints"
  );
  await openSettings(page);

  // Link types come from the mock Jira: Blocks is selected, Relates offered.
  const linkTypes = page.getByTestId("settings-link-types-select--control");
  await expect(linkTypes).toContainText("Blocks");
  await page.getByLabel("Link types", { exact: true }).click();
  await expect(
    page.getByRole("option", { name: "Relates", exact: true })
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await choose(page, "To Do order", "Created");
  await expect(
    page.getByTestId("settings-todo-order-select--control")
  ).toContainText("Created");
  await expect(page.getByLabel("Start date field")).toHaveCount(0);
  await choose(page, "Inversions", "Warn");
  await expect(
    page.getByTestId("settings-inversions-select--control")
  ).toContainText("Warn");

  await page.reload();
  await waitForApp(page);
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My open sprints"
  );
  await openSettings(page);
  await expect(
    page.getByTestId("settings-todo-order-select--control")
  ).toContainText("Created");
  await expect(
    page.getByTestId("settings-inversions-select--control")
  ).toContainText("Warn");
  await expect(linkTypes).toContainText("Blocks");

  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(
    /\d+ issues · \d+ to move · \d+ rank calls|✓ Already in order/
  );
  await expect(page.getByTestId("run-error")).toHaveCount(0);
});
