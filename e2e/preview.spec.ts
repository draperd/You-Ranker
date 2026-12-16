import { expect, gotoApp, offlineOps, test } from "./fixtures";

// Run → Preview against the offline mock Jira, on both pages. The auto
// fixture fails the test on any console error or unmocked route.

const PROJECT_PAGE =
  "?ctx.moduleKey=you-ranker-project-page&ctx.extension.type=jira:projectPage&ctx.extension.project.key=YR&ctx.extension.project.id=10000";

test("previews the default preset on the global page", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My open sprints"
  );
  await page.getByRole("button", { name: "Run" }).click();

  await expect(page.getByTestId("preview-summary")).toHaveText(
    /\d+ issues · \d+ to move · \d+ rank calls/
  );
  // Read-only: it searched, but nothing was ranked.
  const ops = await offlineOps(page);
  expect(ops.map((op) => op.summary)).toContain("POST /rest/api/3/search/jql");
  expect(
    ops.some((op) => op.summary.includes("/rest/agile/1.0/issue/rank"))
  ).toBe(false);
});

test("previews the project's sprint on the project page", async ({ page }) => {
  await gotoApp(page, PROJECT_PAGE);
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "Current sprint (YR)"
  );
  await expect(page.getByLabel("JQL", { exact: true })).toHaveValue(
    "project = YR AND sprint in openSprints() AND issuetype not in subTaskIssueTypes()"
  );
  await page.getByRole("button", { name: "Run" }).click();

  await expect(page.getByTestId("preview-summary")).toHaveText(
    /\d+ issues · \d+ to move · \d+ rank calls|✓ Already in order/
  );
  await expect(page.getByTestId("run-error")).toHaveCount(0);
});

test("shows Jira error for invalid JQL", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My open sprints"
  );
  await page.getByLabel("JQL", { exact: true }).fill("foo = bar");
  await page.getByRole("button", { name: "Run" }).click();

  await expect(page.getByTestId("run-error")).toContainText(
    "Jira couldn't run the query"
  );
  await expect(page.getByTestId("run-error")).toContainText(
    "Field 'foo' does not exist or you do not have permission to view it."
  );
});

test("saves a new preset and survives reload", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My open sprints"
  );
  await page.getByLabel("JQL", { exact: true }).fill("project = YR");
  await page.getByRole("button", { name: "Save as" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("My test preset");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).not.toBeVisible();

  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My test preset"
  );

  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "You Ranker" })).toBeVisible();
  await expect(page.getByTestId("preset-select--control")).toContainText(
    "My test preset"
  );
  await expect(page.getByLabel("JQL", { exact: true })).toHaveValue(
    "project = YR"
  );
});
