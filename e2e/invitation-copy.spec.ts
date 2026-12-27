import { expect, test, type Page } from "@playwright/test";
import { prepareTable } from "./setup";

async function createInvitation(page: Page, username: string) {
  const system = await prepareTable(page.request);
  const room = await page.request.post("/api/rooms", { data: { name: username, system } });
  expect(room.status()).toBe(201);
  await page.goto(`/?room=${(await room.json()).room.id}`);
  await page.getByRole("button", { name: "Create player" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite a player" });
  await dialog.getByLabel("Username").fill(username);
  await dialog.getByRole("button", { name: "Create invitation" }).click();
  await expect(dialog.getByLabel("Invitation link")).toBeVisible();
  return dialog;
}

test("the GM gets a brief, motion-aware confirmation only after the link reaches the clipboard", async ({ page }) => {
  test.setTimeout(60_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.clock.install();
  const dialog = await createInvitation(page, "CopySuccess");
  const link = await dialog.getByLabel("Invitation link").inputValue();
  const copy = dialog.getByRole("button", { name: "Copy link" });
  const copied = dialog.getByRole("button", { name: "Copied" });
  const status = dialog.getByRole("status");
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

  // Hold the real write open to check the intermediate state independently of timing.
  const release = await page.evaluateHandle(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    const { promise, resolve } = Promise.withResolvers<void>();
    navigator.clipboard.writeText = async (value) => {
      await promise;
      await write(value);
    };
    return resolve;
  });
  await copy.click();
  await expect(copy).toBeDisabled();
  await expect(status).toBeEmpty();
  await release.evaluate((finish) => finish());
  await expect(copied).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await expect(status).toHaveText("Invitation link copied.");
  await expect(copied.locator("svg")).not.toHaveCSS("animation-name", "none");
  await page.clock.fastForward(2000);
  await expect(copy).toBeEnabled();
  await expect(status).toBeEmpty();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await copy.press("Enter");
  await expect(copied).toBeVisible();
  await expect(status).toHaveText("Invitation link copied.");
  await expect(copied.locator("svg")).toHaveCSS("animation-name", "none");
  await page.clock.fastForward(2000);
  await expect(copy).toBeEnabled();
});

test("denied or unavailable clipboard access leaves the invitation ready for manual copying", async ({ page }) => {
  test.setTimeout(60_000);
  const dialog = await createInvitation(page, "CopyFallback");
  const input = dialog.getByLabel("Invitation link");
  const original = await input.inputValue();
  const copy = dialog.getByRole("button", { name: "Copy link" });
  const status = dialog.getByRole("status");
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException("Denied", "NotAllowedError"));
  });
  await copy.click();
  await expect(status).toContainText("copy it manually");
  await expect(input).toHaveValue(original);
  await input.click();
  expect(await input.evaluate((field: HTMLInputElement) => [field.selectionStart, field.selectionEnd])).toEqual([
    0,
    original.length
  ]);

  await dialog.getByLabel("Username").fill("AnotherPlayer");
  await dialog.getByRole("button", { name: "Create invitation" }).click();
  await expect(input).not.toHaveValue(original);
  await expect(status).toBeEmpty();
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await copy.click();
  await expect(status).toContainText("copy it manually");
  await expect(input).toHaveValue(/\/invite\/.+/);
  await expect(copy).toBeEnabled();
});
