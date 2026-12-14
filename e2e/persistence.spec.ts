import {
  addTodo,
  expect,
  gotoApp,
  resetOfflineStorage,
  test,
  todoItem,
  waitForApp,
} from "./fixtures";

// The offline KVS lives in localStorage, so todos survive a reload, and each
// account has its own list. Every test starts with an empty context.

const KVS_KEY = "forge-offline:kvs:todos:offline-user-1";

test("keeps todos and their done state across a reload", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Persist me");
  await addTodo(page, "Persist me done");
  await page
    .getByRole("checkbox", { name: "Persist me done", exact: true })
    .click();
  await expect(page.getByText("1 item left", { exact: true })).toBeVisible();

  const stored = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    KVS_KEY
  );
  expect(stored).toContain("Persist me done");

  await page.reload();
  await waitForApp(page);

  await expect(todoItem(page, "Persist me")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Persist me", exact: true })
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Persist me done", exact: true })
  ).toBeChecked();
  await expect(page.getByText("1 item left", { exact: true })).toBeVisible();
});

test("starts empty again after resetOfflineStorage", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Wipe me");

  await resetOfflineStorage(page);
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), KVS_KEY)
  ).toBeNull();
  await page.reload();
  await waitForApp(page);

  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();
});

test("keeps a separate list per account", async ({ page }) => {
  await gotoApp(page, "?accountId=a");
  await addTodo(page, "Account A's todo");

  await gotoApp(page, "?accountId=b");
  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();

  await gotoApp(page, "?accountId=a");
  await expect(todoItem(page, "Account A's todo")).toBeVisible();
});
