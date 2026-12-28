import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("an API key is displayed once and can be revoked from the account page", async ({ page }) => {
  await prepareTable(page.request);
  await page.goto("/");
  const path = "/account/cli-keys";
  await page.locator(".account-chip").click();
  await expect(page.getByRole("link", { name: "API Keys", exact: true })).toHaveAttribute("href", path);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await page.getByLabel("Key name").fill("Travel laptop");
  await page.getByLabel("Expires in").selectOption("7");
  await page.getByRole("button", { name: "Create key" }).click();
  const secret = page.getByLabel("New API key", { exact: true });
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

test("a shared browser session cannot issue a key for a different account from a stale tab", async ({ page }) => {
  await prepareTable(page.request);
  const credentials = { username: "KeySwitchGM", password: "switch-account-password" };
  const created = await page.request.post("/api/accounts", { data: { ...credentials, role: "gm" } });
  expect(created.status()).toBe(201);
  await page.goto("/account/cli-keys");
  await page.getByLabel("Key name").fill("Stale tab");
  await expect(page.getByText(/BrowserTestGM · admin/)).toBeVisible();
  await page.request.post("/api/logout");
  expect((await page.request.post("/api/login", { data: credentials })).ok()).toBe(true);
  await page.getByRole("button", { name: "Create key" }).click();
  await expect(page.getByRole("alert")).toContainText("sign-in changed");
  await expect(page.getByLabel("New API key")).toHaveCount(0);
  await page.getByRole("link", { name: "Reload API Keys" }).click();
  await expect(page.getByText(/KeySwitchGM · gm/)).toBeVisible();
  await expect(page.getByText("Stale tab")).toHaveCount(0);
  await page.request.post("/api/logout");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert")).toContainText("sign-in changed");
  await expect(page.getByRole("button", { name: "Create key" })).toHaveCount(0);
});
