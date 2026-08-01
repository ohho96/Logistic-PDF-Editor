import { test, expect } from "@playwright/test";

test("login and create document flow", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Logistic PDF Editor" })).toBeVisible();
  await page.getByRole("button", { name: "Login as Dispatcher" }).click();

  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await page.getByRole("button", { name: "New Document" }).click();

  await expect(page.getByText("BOL-").first()).toBeVisible({ timeout: 10000 });
});

test("terminal role login", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Login as Terminal" }).click();
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
});
