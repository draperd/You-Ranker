import { expect, gotoApp, offlineOps, test } from "./fixtures";

// Injected Jira REST failures (`?offlineFail=<status>:<METHOD> <path>`,
// docs/OFFLINE_MODE.md). The shell makes no REST or invoke call yet, so this
// only proves that an injected failure doesn't break boot. Y06 adds the real
// journey here: the issue search fails, LoadError shows, Try again recovers.

test("boots with an injected search failure", async ({ page }) => {
  await gotoApp(page, "?offlineFail=503:POST%20/rest/api/3/search/jql");
  await expect(page.getByText("All projects", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Pick a preset and press Run", { exact: true })
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await offlineOps(page)).filter((op) => !op.ok)).toEqual([]);
});
