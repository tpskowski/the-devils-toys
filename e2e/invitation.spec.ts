import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

// Chromium's Credential Management API reads the form's autocomplete fields.
declare const PasswordCredential: new (form: HTMLFormElement) => { id: string; password: string };

test("the invitation form supplies the assigned username and new password for later sign-in", async ({
  page,
  request
}) => {
  test.setTimeout(60_000);
  const system = await prepareTable(request);
  const room = await request.post("/api/rooms", { data: { name: "Invitation Room", system } });
  expect(room.status()).toBe(201);
  const username = "Invited.Player-63";
  const password = "invitation-test-password";
  const response = await request.post(`/api/rooms/${(await room.json()).room.id}/invitations`, { data: { username } });
  expect(response.status()).toBe(201);
  const { token } = (await response.json()).invitation;
  await page.goto(`/invite/${token}`);

  const assigned = page.getByLabel("Username", { exact: true });
  await expect(assigned).toBeVisible();
  await expect(assigned).toHaveValue(username);
  await expect(assigned).toHaveJSProperty("readOnly", true);
  await expect(assigned).toHaveAttribute("autocomplete", "username");
  const chosen = page.getByLabel("Choose a password");
  await expect(chosen).toHaveAttribute("autocomplete", "new-password");
  await chosen.fill(password);
  const credential = await chosen.evaluate((input: HTMLInputElement) => {
    const { id, password } = new PasswordCredential(input.form!);
    return { id, password };
  });
  expect(credential).toEqual({ id: username, password });

  const redemption = page.waitForRequest(`**/api/invitations/${token}/redeem`);
  await page.getByRole("button", { name: "Join the table" }).click();
  expect((await redemption).postDataJSON()).toEqual({ password });
  const roomLink = page.getByRole("link", { name: "Open Invitation Room, Player" });
  await expect(roomLink).toBeVisible();
  await page.getByTitle("Account and more").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.locator('input[autocomplete="username"]').fill(credential.id);
  await page.locator('input[autocomplete="current-password"]').fill(credential.password);
  await page.getByRole("button", { name: "Enter the table" }).click();
  await expect(roomLink).toBeVisible();
});
