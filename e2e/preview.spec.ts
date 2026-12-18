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

test("shows the order diff and the warnings for the mock sprint", async ({
  page,
}) => {
  await gotoApp(page);
  await page.getByRole("button", { name: "Run" }).click();

  // The default preset selects sprint 1 (the only active one): 18 issues
  // (YR-14 is a sub-task the JQL itself excludes), 11 moved by 4 rank calls.
  // Deterministic numbers, checked against buildDataset() once in a unit run.
  await expect(page.getByTestId("preview-summary")).toHaveText(
    "18 issues · 11 to move · 4 rank calls"
  );

  const after = page.getByRole("list", { name: "After" });
  const rows = after.getByRole("listitem");
  await expect(rows).toHaveCount(18);
  await expect(
    page.getByRole("list", { name: "Before" }).getByRole("listitem")
  ).toHaveCount(18);

  // Tier order, read off the lozenges: Done first — YR-17 (it entered Done
  // on 2026-01-08, from its changelog walk) before YR-10 (2026-01-17) — then
  // the To Do blocker YR-6 that pullBlockerUp lifted, then In Progress, then
  // To Do.
  const lozenges = after.locator('[data-testid="tier-lozenge"]');
  await expect(lozenges).toHaveCount(18);
  // innerText returns the CSS-uppercased text, so compare lowercased.
  expect(
    (await lozenges.allInnerTexts()).map((text) => text.toLowerCase())
  ).toEqual([
    "done",
    "done",
    "to do",
    ...Array.from({ length: 6 }, () => "in progress"),
    ...Array.from({ length: 9 }, () => "to do"),
  ]);
  await expect(rows.nth(0)).toContainText("YR-17");
  await expect(rows.nth(1)).toContainText("YR-10");

  // The pulled-up blocker sits directly above the work it blocks.
  await expect(rows.nth(2)).toContainText("YR-6");
  await expect(rows.nth(3)).toContainText("YR-8");

  // 11 highlighted (moved) rows — the summary's "11 to move" — each with a
  // badge; the moved row's highlight really is a background.
  await expect(after.locator('[data-testid="move-badge"]')).toHaveCount(11);
  await expect(rows.nth(2).getByTestId("move-badge")).toHaveText("↑8");
  const backgroundOf = (n: number) =>
    rows.nth(n).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await backgroundOf(2)).not.toBe(await backgroundOf(17));

  // Keys link into the offline site.
  await expect(rows.nth(2).getByRole("link", { name: "YR-6" })).toHaveAttribute(
    "href",
    "https://offline.atlassian.net/browse/YR-6"
  );

  // The warnings, with their total and per-kind counts in the header.
  await expect(
    page.getByRole("button", { name: "Warnings (4)" })
  ).toBeVisible();
  await expect(page.getByTestId("warnings-counts")).toHaveText(
    "Inversions 1 · Pulled up 1 · Broken links 1 · External blockers 1"
  );
  // The Done issue with an open blocker stays an inversion (pullBlockerUp
  // never pulls into Done).
  await expect(
    page.getByText("YR-10 is Done but blocked by YR-11 (In Progress)")
  ).toBeVisible();
  // The resolved inversion is reported once, as pulledUp — not as inversion.
  await expect(
    page.getByText(
      "YR-6 (To Do) was pulled up above YR-8 (In Progress), which it blocks — fix the link or the status"
    )
  ).toBeVisible();
  await expect(
    page.getByText("Cycle YR-4 ⇄ YR-5: ignored the link YR-4 blocks YR-5")
  ).toBeVisible();
  await expect(
    page.getByText("YR-12 is blocked by OPS-1, which isn't in this set")
  ).toBeVisible();

  // Still read-only: nothing was ranked.
  const ops = await offlineOps(page);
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
