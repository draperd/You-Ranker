import { expect, gotoApp, offlineOps, test } from "./fixtures";

// The backlog / sprint entry points (Y08), driven through the offline mock's
// context URL overrides: the app boots in the top frame as if Jira had opened
// it from a board's ••• menu or a sprint card's ••• menu. The auto fixture
// fails the test on any console error or unmocked route.

const SPRINT_ACTION = [
  "?ctx.extension.type=jira:sprintAction",
  "ctx.extension.project.id=10000",
  "ctx.extension.project.key=YR",
  "ctx.extension.project.type=software",
  "ctx.extension.board.id=1",
  "ctx.extension.board.type=scrum",
  "ctx.extension.sprint.id=1",
  "ctx.extension.sprint.state=active",
].join("&");

const BACKLOG_ACTION = [
  "?ctx.extension.type=jira:backlogAction",
  "ctx.extension.project.id=10000",
  "ctx.extension.project.key=YR",
  "ctx.extension.project.type=software",
  "ctx.extension.board.id=1",
  "ctx.extension.board.type=scrum",
].join("&");

const jql = (page: import("@playwright/test").Page) =>
  page.getByLabel("JQL", { exact: true });

test("the sprint action opens on the sprint it was invoked on", async ({
  page,
}) => {
  await gotoApp(page, SPRINT_ACTION);
  await expect(page.getByText("Sprint", { exact: true })).toBeVisible();
  await expect(page.getByTestId("preset-select--control")).toHaveText(
    "This sprint"
  );
  await expect(jql(page)).toHaveValue(/^sprint = 1 AND /);
  // The action modals carry their own Close (the Jira page's is outside).
  await expect(page.getByTestId("close-button")).toBeVisible();

  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(
    /\d+ issues · \d+ to move/
  );
  // The diff starts filtered to the moved issues.
  await expect(
    page.getByRole("checkbox", { name: "Show moved only" })
  ).toBeChecked();

  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(/✓ Ranked/);
  // No refresh hook exists for this module: the user is told to refresh.
  await expect(page.getByTestId("refresh-note")).toContainText(
    "Close and refresh your backlog"
  );
});

test("the backlog action opens on the board's filter", async ({ page }) => {
  await gotoApp(page, BACKLOG_ACTION);
  await expect(page.getByText("Board backlog")).toBeVisible();
  await expect(page.getByTestId("preset-select--control")).toHaveText(
    "Whole backlog"
  );
  await expect(jql(page)).toHaveValue(/^filter = 10001 AND /);
  const ops = await offlineOps(page);
  expect(ops.map((op) => op.summary)).toContain(
    "GET /rest/agile/1.0/board/1/configuration"
  );
});

test("a denied board configuration falls back to the project", async ({
  page,
}) => {
  await gotoApp(
    page,
    `${BACKLOG_ACTION}&offlineFail=403:GET%20/rest/agile/1.0/board/1/configuration`
  );
  await expect(jql(page)).toHaveValue(/^project = YR AND /);
  await expect(page.getByTestId("context-preset-notice")).toContainText(
    "Board filter unavailable"
  );
});

test("the action modal's Close closes its own frame", async ({ page }) => {
  await gotoApp(page, SPRINT_ACTION);
  // The harness can only mount a modal the app opens itself, and the app's
  // modal reuses the current URL, so the context overrides reach the frame
  // (docs/OFFLINE_MODE.md, "Backlog and sprint actions (Y08)").
  await page.evaluate(() => {
    const hook = (
      window as { __youRankerOffline?: { openSelfModal: () => Promise<void> } }
    ).__youRankerOffline;
    if (!hook) throw new Error("the offline dev hook is missing");
    return hook.openSelfModal();
  });
  const modal = page.frameLocator('iframe[data-forge-offline="modal-frame"]');
  await expect(modal.getByTestId("preset-select--control")).toHaveText(
    "This sprint"
  );
  await modal.getByTestId("close-button").click();
  await expect(
    page.locator('iframe[data-forge-offline="modal-frame"]')
  ).toHaveCount(0);
});

test("pages never show the action modal's Close button", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByRole("heading", { name: "You Ranker" })).toBeVisible();
  await expect(page.getByTestId("close-button")).toHaveCount(0);

  await gotoApp(
    page,
    "?ctx.extension.type=jira:projectPage&ctx.extension.project.id=10000&ctx.extension.project.key=YR"
  );
  await expect(page.getByText("Project YR")).toBeVisible();
  await expect(page.getByTestId("close-button")).toHaveCount(0);
});
