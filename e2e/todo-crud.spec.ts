import {
  addTodo,
  expect,
  gotoApp,
  offlineOps,
  test,
  todoItem,
} from "./fixtures";

// Adding, toggling, editing and deleting todos in offline mode: the resolvers
// run in the browser against the localStorage KVS fake.

test("shows the empty state and the greeting", async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByText("Hello, Offline Olive")).toBeVisible();
  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "New to do" })
  ).toHaveAttribute("placeholder", "What needs doing?");
  // The footer only shows once there's a todo.
  await expect(page.getByRole("group", { name: "Filter to dos" })).toHaveCount(
    0
  );
});

test("adds a todo with the Add button", async ({ page }) => {
  await gotoApp(page);
  const input = page.getByRole("textbox", { name: "New to do" });
  await input.fill("Buy milk");
  await page.getByRole("button", { name: "Add", exact: true }).click();

  await expect(todoItem(page, "Buy milk")).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(page.getByText("Nothing to do", { exact: true })).toHaveCount(0);
});

test("adds a todo with Enter", async ({ page }) => {
  await gotoApp(page);
  const input = page.getByRole("textbox", { name: "New to do" });
  await input.fill("Walk the dog");
  await input.press("Enter");

  await expect(todoItem(page, "Walk the dog")).toBeVisible();
  await expect(input).toHaveValue("");
});

test("ignores a blank or whitespace-only title", async ({ page }) => {
  await gotoApp(page);
  const input = page.getByRole("textbox", { name: "New to do" });
  await input.press("Enter");
  await input.fill("   ");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await input.press("Enter");

  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();
  const ops = await offlineOps(page);
  // The op log does record invokes (the initial getTodos), so an empty
  // addTodo filter below means no addTodo was sent.
  expect(
    ops.some((op) => op.op === "invoke" && op.summary === "getTodos")
  ).toBe(true);
  expect(
    ops.filter((op) => op.op === "invoke" && op.summary === "addTodo")
  ).toEqual([]);
});

test("toggles a todo done and counts what's left", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "First");
  await expect(page.getByText("1 item left", { exact: true })).toBeVisible();
  await addTodo(page, "Second");
  await expect(page.getByText("2 items left", { exact: true })).toBeVisible();

  const first = page.getByRole("checkbox", { name: "First", exact: true });
  await expect(first).not.toBeChecked();
  await first.click();
  await expect(first).toBeChecked();
  await expect(page.getByText("1 item left", { exact: true })).toBeVisible();

  await first.click();
  await expect(first).not.toBeChecked();
  await expect(page.getByText("2 items left", { exact: true })).toBeVisible();
});

test("edits a title: Enter saves, Escape cancels", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Old title");

  await page
    .getByRole("button", { name: "Edit Old title", exact: true })
    .click();
  const field = page.getByRole("textbox", {
    name: "Edit title of Old title",
    exact: true,
  });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Old title");
  await field.fill("  New title  ");
  await field.press("Enter");

  await expect(field).toHaveCount(0);
  await expect(todoItem(page, "New title")).toBeVisible();
  await expect(todoItem(page, "Old title")).toHaveCount(0);

  await page
    .getByRole("button", { name: "Edit New title", exact: true })
    .click();
  const second = page.getByRole("textbox", {
    name: "Edit title of New title",
    exact: true,
  });
  await second.fill("Discarded");
  await second.press("Escape");

  await expect(second).toHaveCount(0);
  await expect(todoItem(page, "New title")).toBeVisible();
  await expect(todoItem(page, "Discarded")).toHaveCount(0);
});

test("edits a title after a double-click on the row", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Double me");

  await page.getByText("Double me", { exact: true }).dblclick();
  const field = page.getByRole("textbox", {
    name: "Edit title of Double me",
    exact: true,
  });
  await field.fill("Doubled");
  await field.press("Enter");

  await expect(todoItem(page, "Doubled")).toBeVisible();
});

test("deletes a todo", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Keep me");
  await addTodo(page, "Delete me");

  await page
    .getByRole("button", { name: "Delete Delete me", exact: true })
    .click();

  await expect(todoItem(page, "Delete me")).toHaveCount(0);
  await expect(todoItem(page, "Keep me")).toBeVisible();
  await expect(page.getByText("1 item left", { exact: true })).toBeVisible();

  await page
    .getByRole("button", { name: "Delete Keep me", exact: true })
    .click();
  await expect(page.getByText("Nothing to do", { exact: true })).toBeVisible();
});
