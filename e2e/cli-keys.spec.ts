import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("a CLI key is displayed once and can be revoked from the account page", async ({ page }) => {
  await prepareTable(page.request);
  await page.goto("/");
  const path = "/account/cli-keys";
  await expect(page.getByRole("link", { name: "CLI keys", exact: true })).toHaveAttribute("href", path);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await page.getByLabel("Key name").fill("Travel laptop");
  await page.getByLabel("Expires in").selectOption("7");
  await page.getByRole("button", { name: "Create key" }).click();
  const secret = page.getByLabel("New CLI key", { exact: true });
  await expect(secret).toHaveValue(/^tdt_[A-Za-z0-9_-]{43}$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(secret).toHaveCount(0);
  await page.reload();
  const row = page.getByRole("article").filter({ hasText: "Travel laptop" });
  await expect(row).toBeVisible();
  await expect(secret).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "Revoke" }).click();
  await expect(row).toHaveCount(0);
});
