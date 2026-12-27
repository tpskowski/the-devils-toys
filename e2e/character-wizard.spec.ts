import { expect, test, type Page } from "@playwright/test";
import { prepareTable } from "./setup";

test("only an explicit discard removes a character wizard draft", async ({ page, context }) => {
  const system = await prepareTable(page.request);
  const result = await page.request.post("/api/rooms", { data: { name: "Wizard room", system } });
  expect(result.status()).toBe(201);
  const { room } = await result.json();
  const characters = "/api/rooms/" + room.id + "/characters";
  const list = async () => (await (await context.request.get(characters)).json()).characters;

  async function openRoster(tab: Page) {
    await tab.goto("/?room=" + room.id);
    await tab.getByTitle("Manage characters", { exact: true }).click();
  }

  await openRoster(page);
  await page.getByRole("button", { name: "Make one", exact: true }).first().click();
  const wizard = page.locator(".character-builder");
  const exit = page.locator("dialog.wizard-exit");
  await expect(wizard).toBeVisible();
  const [draft] = await list();
  expect(draft.creation.stepId).toBe("how-it-works");
  await wizard.getByRole("button", { name: "Close", exact: true }).click();
  await expect(exit.getByRole("button", { name: "Keep draft" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(exit).toHaveCount(0);
  await expect(wizard).toBeVisible();
  await wizard
    .locator(".cb-summary-label")
    .filter({ hasText: /^Name$/ })
    .click();
  await wizard.getByPlaceholder("Choose your own name").fill("Evening Star");
  await page.keyboard.press("Escape");
  await expect(exit).toBeVisible();
  await page.close();

  const tab = await context.newPage();
  await openRoster(tab);
  const resume = tab.getByRole("button", { name: "Carry on with make one" });
  const prompt = tab.locator("dialog.wizard-exit");
  await resume.click();
  await expect(tab.getByPlaceholder("Choose your own name")).toHaveValue("Evening Star");
  await tab.mouse.click(4, 4);
  await prompt.getByText("Continue editing").click();
  await tab.keyboard.press("Escape");
  await prompt.getByText("Keep draft", { exact: true }).click();
  await expect(resume).toBeVisible();
  expect(await list()).toMatchObject([{ id: draft.id, name: "Evening Star", creation: { stepId: "name" } }]);
  await resume.click();
  await tab.keyboard.press("Escape");
  await prompt.getByText("Discard draft").click();
  await expect(tab.locator(".character-builder")).toHaveCount(0);
  expect(await list()).toEqual([]);
});
