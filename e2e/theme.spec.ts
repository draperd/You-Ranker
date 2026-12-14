import { expect, gotoApp, test } from "./fixtures";

// The `?theme=` knob sets Atlaskit's color mode on <html>.

test("renders in dark mode with ?theme=dark", async ({ page }) => {
  await gotoApp(page, "?theme=dark");
  await expect(page.locator("html")).toHaveAttribute("data-color-mode", "dark");
  await expect(page.getByRole("textbox", { name: "New to do" })).toBeVisible();
});

test("renders in light mode by default", async ({ page }) => {
  await gotoApp(page);
  await expect(page.locator("html")).toHaveAttribute(
    "data-color-mode",
    "light"
  );
  await expect(page.getByRole("textbox", { name: "New to do" })).toBeVisible();
});
