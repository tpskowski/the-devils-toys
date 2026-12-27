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

test("Keep draft restores unapplied training, entry choices and marks after reload", async ({ page }) => {
  const system = await prepareTable(page.request);
  const { room } = await (await page.request.post("/api/rooms", { data: { name: "Choice drafts", system } })).json();
  const path = "/api/rooms/" + room.id + "/characters";
  const start = await page.request.post(path, { data: { name: "River", startCreation: true } });
  expect(start.status()).toBe(201);
  // Exercise both selection controls without adding a second training system to the fixture.
  let entries = false;
  await page.route("**" + path, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    const character = data.characters.find((item: { name: string }) => item.name === "River");
    Object.assign(character.sheet, { job: "Scout", rank: "1" });
    character.creation.stepId = "choices";
    character.creation.steps.training = { selectedRatings: ["tracking"] };
    const step = entries
      ? {
          kind: "grant",
          id: "choices",
          label: "Equipment",
          entryChoices: {
            requires: { field: "job", value: "Scout" },
            ratingStep: "training",
            common: [],
            byRating: { tracking: ["Compass"] },
            maximum: 1,
            entryText: "Basic",
            marking: { field: "rank", label: "Ready", ladder: [{ atLeast: 1, value: 1 }] }
          }
        }
      : {
          kind: "derive",
          id: "choices",
          label: "Training",
          derive: [{ key: "tracking", op: "constant", value: 1 }],
          selection: {
            groupField: "job",
            countField: "rank",
            counts: { "1": 1 },
            groups: { Scout: { fields: ["tracking"] } },
            groupMinimum: 1,
            multiplier: 2
          }
        };
    data.creationDefinition.steps = [{ step }];
    await route.fulfill({ response, json: data });
  });
  const wizard = page.locator(".character-builder");
  const open = async () => {
    await page.goto("/?room=" + room.id);
    await page.getByTitle("Manage characters", { exact: true }).click();
    await page.getByRole("button", { name: "Carry on with make one" }).click();
    await expect(wizard).toBeVisible();
  };
  const keep = async () => {
    await wizard.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Keep draft" }).click();
    await expect(wizard).toHaveCount(0);
  };
  await open();
  const rating = wizard.getByRole("checkbox", { name: "tracking" });
  await rating.check();
  await keep();
  await open();
  await expect(rating).toBeChecked();
  await keep();
  entries = true;
  await open();
  const item = wizard.getByRole("checkbox", { name: "Compass" });
  const mark = wizard.getByRole("checkbox", { name: "Ready" });
  await item.check();
  await mark.check();
  await keep();
  await open();
  await expect(item).toBeChecked();
  await expect(mark).toBeChecked();
});
