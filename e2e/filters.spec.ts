import { type Page } from "@playwright/test";
import {
  addTodo,
  expect,
  gotoApp,
  test,
  todoItem,
  todoItems,
} from "./fixtures";

// The All / Active / Completed filters and "Clear completed". The offline dev
// toolbar is on the page too, so filter buttons are scoped to their group.

function filterButton(page: Page, name: "All" | "Active" | "Completed") {
  return page
    .getByRole("group", { name: "Filter to dos" })
    .getByRole("button", { name, exact: true });
}

async function addMix(page: Page): Promise<void> {
  await addTodo(page, "Active one");
  await addTodo(page, "Done one");
  await addTodo(page, "Active two");
  await page.getByRole("checkbox", { name: "Done one", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Done one", exact: true })
  ).toBeChecked();
  await expect(page.getByText("2 items left", { exact: true })).toBeVisible();
}

test("filters by All, Active and Completed", async ({ page }) => {
  await gotoApp(page);
  await addMix(page);

  await expect(filterButton(page, "All")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(todoItems(page)).toHaveCount(3);

  await filterButton(page, "Active").click();
  await expect(filterButton(page, "Active")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(filterButton(page, "All")).toHaveAttribute(
    "aria-pressed",
    "false"
  );
  await expect(todoItem(page, "Active one")).toBeVisible();
  await expect(todoItem(page, "Active two")).toBeVisible();
  await expect(todoItem(page, "Done one")).toHaveCount(0);

  await filterButton(page, "Completed").click();
  await expect(filterButton(page, "Completed")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(todoItem(page, "Done one")).toBeVisible();
  await expect(todoItem(page, "Active one")).toHaveCount(0);
  await expect(todoItem(page, "Active two")).toHaveCount(0);

  await filterButton(page, "All").click();
  await expect(filterButton(page, "All")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(todoItems(page)).toHaveCount(3);
});

test("shows the empty message of each filter", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Only one");

  await filterButton(page, "Completed").click();
  await expect(
    page.getByText("Nothing completed yet", { exact: true })
  ).toBeVisible();

  await filterButton(page, "Active").click();
  await expect(todoItem(page, "Only one")).toBeVisible();
  await page.getByRole("checkbox", { name: "Only one", exact: true }).click();
  await expect(
    page.getByText("Nothing left to do", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("0 items left", { exact: true })).toBeVisible();
});

test("clears the completed todos", async ({ page }) => {
  await gotoApp(page);
  await addMix(page);
  const clear = page.getByRole("button", {
    name: "Clear completed",
    exact: true,
  });
  await expect(clear).toBeEnabled();

  await clear.click();

  await expect(todoItem(page, "Done one")).toHaveCount(0);
  await expect(todoItem(page, "Active one")).toBeVisible();
  await expect(todoItem(page, "Active two")).toBeVisible();
  await expect(clear).toBeDisabled();
});

test("disables Clear completed when nothing is done", async ({ page }) => {
  await gotoApp(page);
  await addTodo(page, "Not done");
  await expect(
    page.getByRole("button", { name: "Clear completed", exact: true })
  ).toBeDisabled();
});
