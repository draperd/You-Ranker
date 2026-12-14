import {
  addTodo,
  clearFailures,
  expect,
  gotoApp,
  setInvokeFailures,
  test,
  todoItem,
} from "./fixtures";

// Injected resolver failures. The app catches them, and neither it nor the
// harness logs them, so no allowedErrors are needed.

test("shows a load error and recovers on Try again", async ({ page }) => {
  await gotoApp(page, "?offlineFailInvoke=getTodos");

  const alert = page.getByRole("alert").filter({
    hasText: "Couldn't load your to dos",
  });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(
    "[forge-offline] Injected failure for invoke getTodos"
  );
  await expect(page.getByRole("textbox", { name: "New to do" })).toHaveCount(0);

  await clearFailures(page);
  await alert.getByRole("button", { name: "Try again", exact: true }).click();

  await expect(page.getByRole("textbox", { name: "New to do" })).toBeVisible();
  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test("shows a save error, keeps the typed text and retries", async ({
  page,
}) => {
  await gotoApp(page);
  await addTodo(page, "one");

  await setInvokeFailures(page, ["addTodo"]);
  const input = page.getByRole("textbox", { name: "New to do" });
  await input.fill("two");
  await input.press("Enter");

  const alert = page.getByRole("alert").filter({
    hasText: "Couldn't save your change",
  });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(
    "[forge-offline] Injected failure for invoke addTodo"
  );
  await expect(alert.getByRole("button", { name: "Dismiss" })).toBeVisible();
  await expect(input).toHaveValue("two");
  await expect(todoItem(page, "one")).toBeVisible();
  await expect(todoItem(page, "two")).toHaveCount(0);

  await clearFailures(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();

  await expect(todoItem(page, "two")).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(alert).toHaveCount(0);
});

test("dismisses the save error", async ({ page }) => {
  await gotoApp(page);
  await setInvokeFailures(page, ["addTodo"]);
  const input = page.getByRole("textbox", { name: "New to do" });
  await input.fill("never saved");
  await input.press("Enter");

  const alert = page.getByRole("alert").filter({
    hasText: "Couldn't save your change",
  });
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();
});
