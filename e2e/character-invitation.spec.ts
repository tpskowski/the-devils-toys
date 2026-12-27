import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("the room invitation is opt-in, dismissible, and only for unassigned players", async ({
  page,
  browser,
  baseURL
}) => {
  test.setTimeout(120000);
  const system = await prepareTable(page.request);
  const name = "Wizard invitation";
  const create = await page.request.post("/api/rooms", { data: { name, system } });
  const { room } = await create.json();
  const path = "/api/rooms/" + room.id;
  expect(room.characterWizardOnEntry).toBe(false);
  await page.goto("/?room=" + room.id);
  await page.getByTitle("Room settings", { exact: true }).click();
  const toggle = page.getByRole("checkbox", { name: /Present new players/ });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(toggle).toHaveCount(0);
  expect((await (await page.request.get(path)).json()).room.characterWizardOnEntry).toBe(true);
  await expect(page.getByRole("dialog", { name: "Make one", exact: true })).toHaveCount(0);
  const invitation = await page.request.post(path + "/invitations", { data: { username: "Recruit" + room.id } });
  const { token } = (await invitation.json()).invitation;
  const context = await browser.newContext({ baseURL });
  try {
    const redeem = await context.request.post("/api/invitations/" + token + "/redeem", {
      data: { password: "wizard-recruit-test" }
    });
    expect(redeem.ok()).toBeTruthy();
    expect((await context.request.patch(path, { data: { characterWizardOnEntry: false } })).status()).toBe(403);
    const player = await context.newPage();
    const prompt = player.getByRole("dialog", { name: "Make one", exact: true });
    await player.goto("/?room=" + room.id);
    await prompt.getByRole("button", { name: "Later" }).click();
    await expect(prompt).toHaveCount(0);
    expect((await (await context.request.get(path + "/characters")).json()).characters).toHaveLength(0);
    await player.reload();
    await prompt.getByRole("button", { name: "Make one" }).click();
    await expect(player.locator(".character-builder")).toBeVisible();
    const roster = await (await context.request.get(path + "/characters")).json();
    expect(roster.characters).toHaveLength(1);
    expect(roster.activeCharacterId).toBe(roster.characters[0].id);
    await player.reload();
    await player.getByTitle("Manage characters", { exact: true }).click();
    await expect(player.getByRole("button", { name: "Carry on with make one" })).toBeVisible();
    await expect(player.locator(".hero-entry-prompt")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
