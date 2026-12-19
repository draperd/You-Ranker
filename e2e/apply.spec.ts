import {
  expect,
  gotoApp,
  offlineFlags,
  swapMockRankKeys,
  test,
} from "./fixtures";

// Apply, verify & undo against the offline mock Jira (Y07). The default
// preset deterministically yields 18 issues · 11 to move · 4 rank calls.
// The auto fixture fails the test on any console error or unmocked route.

const FULL_PREVIEW = "18 issues · 11 to move · 4 rank calls";

async function runDefault(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(FULL_PREVIEW);
}

test("applies the plan, verifies it and flags success", async ({ page }) => {
  // A little latency keeps the progress line observable (without it the
  // whole apply can finish before Playwright polls).
  await gotoApp(page, "?offlineLatency=150");
  await runDefault(page);

  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-progress")).toHaveText(
    /Ranking… (call 1 of 4|4 rank calls)/
  );
  await expect(page.getByTestId("apply-result")).toHaveText(
    "✓ Ranked 18 issues in 4 calls — already in order"
  );
  const flags = await offlineFlags(page);
  expect(flags.some((flag) => flag.type === "success")).toBe(true);

  // The snapshot makes Undo available; the mock's order persists, so a
  // reload + Run finds everything already in order.
  await expect(page.getByTestId("undo-button")).toBeEnabled();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(
    "✓ Already in order"
  );
});

test("undo restores the original order", async ({ page }) => {
  await gotoApp(page);
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    /✓ Ranked 18 issues in 4 calls/
  );

  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    "✓ Restored 18 issues to the order before the apply"
  );
  const flags = await offlineFlags(page);
  expect(
    flags.some(
      (flag) => flag.type === "success" && flag.title.includes("Restored")
    )
  ).toBe(true);

  // A fresh Run plans the original moves again.
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(FULL_PREVIEW);
});

test("a stale no-op apply keeps the earlier undo snapshot", async ({
  page,
}) => {
  await gotoApp(page);
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    /✓ Ranked 18 issues in 4 calls/
  );
  // The apply left a snapshot of the original (jumbled) order.

  // Someone jumbles the order again, so a new preview plans moves…
  await swapMockRankKeys(page, "YR-1", "YR-2");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(
    /18 issues · \d+ to move · \d+ rank calls/
  );
  // …then someone ranks it to the target before Apply: the stale re-plan
  // finds nothing left to move, so the apply is a no-op.
  await swapMockRankKeys(page, "YR-1", "YR-2");
  await page.getByTestId("apply-button").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("The order changed since the preview");
  await expect(dialog).toContainText("0 moves now");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    "✓ Ranked 18 issues in 0 calls — already in order"
  );

  // The no-op apply must not have clobbered the snapshot: Undo still
  // restores the order from before the first apply…
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    "✓ Restored 18 issues to the order before the apply"
  );
  // …which a fresh Run proves by planning the original moves again.
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(FULL_PREVIEW);
});

test("reports a failed undo honestly", async ({ page }) => {
  await gotoApp(page);
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    /✓ Ranked 18 issues in 4 calls/
  );

  // Reload with YR-6 failing every rank call (the snapshot lives in
  // sessionStorage, so Undo survives the reload).
  await gotoApp(page, "?offlineRankFail=YR-6");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("preview-summary")).toHaveText(
    "✓ Already in order"
  );

  // The undo's rank call that moves YR-6 answers a 207, so the order never
  // gets all the way back: a failed restore, reported as one.
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("apply-result")).toContainText(
    "⚠ Undo didn't fully restore the original order"
  );
  await expect(page.getByTestId("apply-result")).toContainText(
    /issues still differ from the order before the apply/
  );
  await expect(page.getByTestId("apply-failures")).toContainText(
    "YR-6 — Injected rank failure"
  );
  const flags = await offlineFlags(page);
  expect(
    flags.some(
      (flag) =>
        flag.type === "warning" &&
        flag.title === "Undo didn't fully restore the original order"
    )
  ).toBe(true);

  // The snapshot is kept, so Undo can be tried again.
  await expect(page.getByTestId("undo-button")).toBeEnabled();
});

test("retries a 409 rank conflict and still succeeds", async ({ page }) => {
  await gotoApp(page, "?offlineRankConflictOnce=1");
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    "✓ Ranked 18 issues in 4 calls — already in order"
  );
});

test("reports a per-issue 207 failure and offers Run again", async ({
  page,
}) => {
  // YR-6 is one of the 11 issues the default plan moves.
  await gotoApp(page, "?offlineRankFail=YR-6");
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    /⚠ \d+ issues still out of order/
  );
  await expect(page.getByTestId("apply-failures")).toContainText(
    "YR-6 — Injected rank failure"
  );
  await expect(page.getByRole("button", { name: "Run again" })).toBeVisible();
});

test("cancelling mid-apply leaves a consistent state", async ({ page }) => {
  // Latency keeps the apply slow enough to cancel between rank calls.
  await gotoApp(page, "?offlineLatency=300");
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-progress")).toHaveText(/call 1 of 4/);
  await page.getByTestId("apply-cancel").click();
  await expect(page.getByTestId("apply-result")).toHaveText(
    /Stopped after [1-3] of 4 rank calls/
  );

  // A re-run plans the remainder, not the full original plan.
  await page.getByRole("button", { name: "Run" }).click();
  // The new Run cleared the stop result: only its own preview shows.
  await expect(page.getByTestId("apply-result")).toHaveCount(0);
  const summary = page.getByTestId("preview-summary");
  await expect(summary).toHaveText(/18 issues · \d+ to move · \d+ rank calls/);
  expect(await summary.innerText()).not.toContain("11 to move");
});

test("detects a stale preview and asks before applying", async ({ page }) => {
  await gotoApp(page);
  await runDefault(page);
  // Someone changes the order between the preview and Apply.
  await swapMockRankKeys(page, "YR-1", "YR-2");

  await page.getByTestId("apply-button").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("The order changed since the preview");
  await expect(dialog).toContainText(/moves now/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("apply-result")).toHaveCount(0);
  await expect(page.getByTestId("preview-summary")).toHaveText(
    /18 issues · \d+ to move · \d+ rank calls/
  );
});

test("stops with the permission message on a rank 403", async ({ page }) => {
  await gotoApp(page, "?offlineFail=403:PUT%20/rest/agile/1.0/issue/rank");
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  const result = page.getByTestId("apply-result");
  // The rank permission, the call that was refused (so the popup is
  // decidable), and Jira's own words — not one generic permissions line.
  await expect(result).toContainText("Jira refused to rank the issues");
  await expect(result).toContainText(/Schedule issues permission/);
  await expect(result).toContainText(
    "Jira answered HTTP 403 for /rest/agile/1.0/issue/rank."
  );
  await expect(result).toContainText(
    "Jira said: [forge-offline] Injected failure for PUT /rest/agile/1.0/issue/rank"
  );
});

test("explains a rank 401 as app access, not a missing Jira permission", async ({
  page,
}) => {
  // What a live site answered before the rank scope was declared: search
  // works, and Apply is refused with a 401 the old mapping read as a
  // generic "Jira refused access".
  await gotoApp(page, "?offlineFail=401:PUT%20/rest/agile/1.0/issue/rank");
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  const result = page.getByTestId("apply-result");
  await expect(result).toContainText("Jira refused to rank the issues");
  await expect(result).toContainText(
    "Jira answered HTTP 401 for /rest/agile/1.0/issue/rank."
  );
  await expect(result).toContainText(/forge deploy/);
  await expect(result).toContainText(/forge install --upgrade/);
});

test("reports the calls applied before a rank 403 stop", async ({ page }) => {
  // The first rank call succeeds, the second answers 403: the apply stops
  // mid-plan with one call already in Jira.
  await gotoApp(page, "?offlineRankErrorAfter=1");
  await runDefault(page);
  await page.getByTestId("apply-button").click();
  await expect(page.getByTestId("apply-result")).toContainText(
    /Schedule issues permission/
  );
  await expect(page.getByTestId("apply-result")).toContainText(
    "1 of 4 rank calls were applied before the error"
  );

  // A new Run replaces the error result with its own preview, and plans
  // only the remainder.
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByTestId("apply-result")).toHaveCount(0);
  const summary = page.getByTestId("preview-summary");
  await expect(summary).toHaveText(/18 issues · \d+ to move · \d+ rank calls/);
  expect(await summary.innerText()).not.toContain("11 to move");
});
