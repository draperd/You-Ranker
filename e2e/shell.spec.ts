import { expect, gotoApp, test } from "./fixtures";

// The empty You Ranker shell on both of its pages. The auto fixture fails the
// test on any page or console error.

test("shows the shell on the global page", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByTestId("you-ranker-app")).toBeVisible();
  await expect(
    page.getByText(/Re-rank Jira issues in one click/)
  ).toBeVisible();
  await expect(page.getByText("All projects", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Pick a preset and press Run", { exact: true })
  ).toBeVisible();
});

test("names the project on the emulated project page", async ({ page }) => {
  await gotoApp(
    page,
    "?ctx.moduleKey=you-ranker-project-page&ctx.extension.type=jira:projectPage&ctx.extension.project.key=YR&ctx.extension.project.id=10000"
  );
  await expect(page.getByText("Project YR", { exact: true })).toBeVisible();
  await expect(page.getByText("All projects", { exact: true })).toHaveCount(0);
});

test("opens the in-app help and closes it with Escape", async ({ page }) => {
  await gotoApp(page);
  await page.getByRole("button", { name: "Help" }).click();
  const dialog = page.getByTestId("help-dialog");
  await expect(dialog).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "What it does" })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
