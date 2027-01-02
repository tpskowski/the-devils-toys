import { expect, test, type Page } from "@playwright/test";
import { runBrowserSmoke } from "../scripts/rust/previous-client.mjs";

interface MaintenanceHarness {
  base: string;
  tablesBase: string;
  setup(username: string, password: string): Promise<unknown>;
}

// Maintenance is instance-wide. Use a dedicated pair of servers so a failure
// cannot leave the other browser specs locked out of their shared database.
test("blocked first reads recover even if a pause ends before the next status check", async ({ browser, page }) => {
  test.setTimeout(90_000);
  await runBrowserSmoke(
    "Maintenance read recovery",
    async ({ base, tablesBase, setup }: MaintenanceHarness) => {
      const password = "maintenance-test-password";
      const admin = { username: "ReadAdmin", password };
      await setup(admin.username, password);
      expect((await page.request.post(base + "/api/login", { data: admin })).ok()).toBe(true);
      const gm = { username: "ReadGM", password, role: "gm" };
      expect((await page.request.post(base + "/api/accounts", { data: gm })).ok()).toBe(true);
      const pause = async (enabled: boolean) => {
        const response = await page.request.put(base + "/api/management/maintenance", {
          data: { enabled, message: "Read recovery test" }
        });
        expect(response.ok()).toBe(true);
      };
      const context = await browser.newContext();
      try {
        expect((await context.request.post(base + "/api/login", { data: gm })).ok()).toBe(true);
        const created = await context.request.post(base + "/api/rooms", {
          data: { name: "Read recovery", system: "toybox" }
        });
        expect(created.ok()).toBe(true);
        const toy = await context.newPage();
        // The server really rejected this read, but the maintenance check
        // triggered by the late 503 will see normal service again.
        await toy.route(
          "**/api/rooms",
          async (route) => {
            await pause(true);
            const response = await route.fetch();
            expect(response.status()).toBe(503);
            await pause(false);
            await route.fulfill({ response });
          },
          { times: 1 }
        );
        await toy.goto(base);
        await expect(toy.getByRole("link", { name: "Open Read recovery, Game master" })).toBeVisible();
        await toy.close();

        const set = await context.request.post(tablesBase + "/api/table-sets", {
          data: { name: "Recovery set", markdown: "| d6 | Door |\n| --- | --- |\n| 1-6 | Red |" }
        });
        expect(set.ok()).toBe(true);
        const editor = await context.newPage();
        await editor.goto(tablesBase);
        await editor.route(
          "**/api/table-sets/*",
          async (route) => {
            await pause(true);
            await route.continue();
          },
          { times: 1 }
        );
        await editor.getByRole("button", { name: /Recovery set/ }).click();
        const dialog = editor.getByRole("dialog", { name: "Maintenance in progress" });
        await expect(dialog).toBeVisible();
        await pause(false);
        await expect(dialog).toHaveCount(0, { timeout: 12000 });
        await expect(editor.getByLabel("Set name")).toHaveValue("Recovery set");
      } finally {
        await context.close();
      }
    },
    { withTablesServer: true }
  );
});

test("room panels and standalone pages retry interrupted reads without reopening the page", async ({
  browser,
  page
}) => {
  test.setTimeout(120_000);
  await runBrowserSmoke(
    "Maintenance interrupted reads",
    async ({ base, tablesBase, setup }: MaintenanceHarness) => {
      const password = "maintenance-test-password";
      const admin = { username: "ReadAdmin", password };
      await setup(admin.username, password);
      expect((await page.request.post(base + "/api/login", { data: admin })).ok()).toBe(true);
      const gm = { username: "Reader", password, role: "gm" };
      expect((await page.request.post(base + "/api/accounts", { data: gm })).ok()).toBe(true);
      const context = await browser.newContext();
      try {
        expect((await context.request.post(base + "/api/login", { data: gm })).ok()).toBe(true);
        const created = await context.request.post(base + "/api/rooms", {
          data: { name: "Read test", system: "toybox" }
        });
        const { room } = await created.json();
        const path = base + "/api/rooms/" + room.id;
        const invited = await context.request.post(path + "/invitations", { data: { username: "NewPlayer" } });
        const { token } = (await invited.json()).invitation;
        const pause = async (enabled: boolean) => {
          const response = await page.request.put(base + "/api/management/maintenance", {
            data: { enabled, message: "Paused during read" }
          });
          expect(response.ok()).toBe(true);
        };
        // Return a real maintenance failure after service has resumed. No
        // status check or socket notification will have observed this pause.
        await pause(true);
        const rejected = await context.request.get(path + "/group");
        expect(rejected.status()).toBe(503);
        await pause(false);
        const interrupt = (tab: Page, url: string, times = 1) =>
          tab.route(url, (route) => route.fulfill({ response: rejected }), { times });
        const toy = await context.newPage();
        // Both the sheet definitions and the Group panel request this endpoint.
        await interrupt(toy, path + "/group", 2);
        await toy.goto(base + "/?room=" + room.id);
        await toy.getByRole("button", { name: "Group", exact: true }).click();
        await expect(toy.locator(".group-save-status")).toHaveText("Read only", { timeout: 15000 });
        await toy.close();

        const reader = await context.newPage();
        await interrupt(reader, path + "/rules");
        await reader.goto(base + "/rules/toybox?room=" + room.id);
        await expect(reader.locator(".rules-reading :is(h1,h2)").first()).toBeVisible();
        await interrupt(reader, base + "/api/help");
        await reader.goto(base + "/help");
        await expect(reader.locator(".help-menu button").first()).toBeVisible();
        await interrupt(reader, tablesBase + "/api/guide");
        await reader.goto(tablesBase + "/guide");
        // Recovery can wait for the next four-second maintenance poll.
        await expect(reader.locator(".guide-toc button").first()).toBeVisible({ timeout: 15000 });
        await reader.close();

        // This time the dialog actually opens. A second pause must leave the
        // password in the form and must not submit the invitation.
        const guest = await browser.newPage();
        try {
          await guest.route(
            base + "/api/invitations/" + token,
            async (route) => {
              await pause(true);
              await route.continue();
            },
            { times: 1 }
          );
          await guest.goto(base + "/invite/" + token);
          const dialog = guest.getByRole("dialog", { name: "Maintenance in progress" });
          const resume = async () => {
            await expect(dialog).toBeVisible({ timeout: 12000 });
            await pause(false);
            await expect(dialog).toHaveCount(0, { timeout: 12000 });
          };
          await resume();
          const chosen = guest.getByLabel("Choose a password");
          await chosen.fill(password);
          await pause(true);
          await resume();
          await expect(chosen).toHaveValue(password);
          await expect(guest.getByLabel("Username", { exact: true })).toHaveValue("NewPlayer");
        } finally {
          await guest.close();
        }
      } finally {
        await context.close();
      }
    },
    { withTablesServer: true }
  );
});

test("both applications cover open editors and restore drafts after maintenance", async ({ browser, page }) => {
  test.setTimeout(120_000);
  await runBrowserSmoke(
    "Maintenance browser test",
    async ({ base, tablesBase, setup }: MaintenanceHarness) => {
      const password = "maintenance-test-password";
      const admin = { username: "BrowserAdmin", password };
      await setup(admin.username, password);
      expect((await page.request.post(base + "/api/login", { data: admin })).ok()).toBe(true);
      const credentials = { username: "BrowserGM", password };
      const create = async (username: string, role: string) => {
        const response = await page.request.post(base + "/api/accounts", { data: { username, password, role } });
        expect(response.status()).toBe(201);
        return (await response.json()).account;
      };
      const resetUrl = async (id: number) => {
        const reset = await page.request.post(base + `/api/management/players/${id}/password-reset`);
        expect(reset.ok()).toBe(true);
        return base + "/reset-password#token=" + (await reset.json()).token;
      };
      const gmReset = await resetUrl((await create(credentials.username, "gm")).id);
      const adminReset = await resetUrl((await create("BackupAdmin", "admin")).id);
      const gm = await browser.newContext();
      const visitor = await browser.newContext({ viewport: { width: 375, height: 760 } });
      try {
        expect((await gm.request.post(base + "/api/login", { data: credentials })).ok()).toBe(true);
        const created = await gm.request.post(base + "/api/rooms", { data: { name: "Draft Room", system: "toybox" } });
        expect(created.status()).toBe(201);
        const { room } = await created.json();
        const toy = await gm.newPage();
        const errors: string[] = [];
        toy.on("pageerror", (error) => errors.push(error.message));
        await toy.goto(base);
        await toy.getByRole("link", { name: "Open Draft Room, Game master" }).click();
        const chat = toy.getByLabel("Chat message");
        await chat.fill("An unfinished message");
        const wiki = toy.getByRole("button", { name: "Wiki", exact: true });
        await expect(wiki).toBeVisible();
        const config = await gm.newPage();
        await config.goto(base + "/config?room=" + room.id + "#npcs");
        await config.getByRole("button", { name: "New", exact: true }).click();
        const notes = config.getByRole("textbox", { name: "Notes", exact: true });
        await notes.fill("Unpublished NPC notes");
        const editor = await gm.newPage();
        await editor.goto(tablesBase);
        await editor.getByRole("button", { name: "New set" }).click();
        const name = editor.getByLabel("Set name");
        await name.fill("An unfinished name");

        await page.goto(base + "/management");
        await page.getByRole("button", { name: "Maintenance", exact: true }).click();
        const reason = "Moving the campaign to a new disk.";
        await page.getByLabel(/Public message/).fill(reason);
        await page.getByRole("button", { name: "Start maintenance" }).click();
        await expect(page.getByText("Maintenance active")).toBeVisible();
        const notice = (tab: typeof page) => tab.getByRole("dialog", { name: "Maintenance in progress" });
        for (const tab of [toy, config, editor]) {
          await expect(notice(tab)).toContainText(reason, { timeout: 12000 });
          await tab.keyboard.press("Escape");
          await expect(notice(tab)).toBeVisible();
        }

        // An admin can still edit the room while the GM's reads are blocked.
        const changed = await page.request.patch(base + "/api/rooms/" + room.id, { data: { wikiEnabled: false } });
        expect(changed.status()).toBe(204);

        const guest = await visitor.newPage();
        await guest.goto(base);
        await expect(notice(guest)).toContainText("The Devil’s Toys");
        await guest.goto(gmReset);
        await expect(notice(guest)).toContainText(reason);
        await guest.goto(adminReset);
        await expect(guest.getByLabel("New password")).toBeVisible();
        await expect(notice(guest)).toHaveCount(0);
        await guest.goto(tablesBase);
        await expect(notice(guest)).toContainText("The Devil’s Tables");
        await guest.getByText("Administrator sign-in").click();
        await guest.getByLabel("Username").fill(admin.username);
        await guest.getByLabel("Password").fill(password);
        await guest.getByRole("button", { name: "Sign in" }).click();
        await expect(guest.getByText("Maintenance active")).toBeVisible();
        await expect(guest.getByRole("button", { name: "New set" })).toBeVisible();

        // The server may still be warming up after the pause. A temporary
        // failure listing rooms must not remove the open room's editor.
        await config.route(
          "**/api/room-config/rooms",
          (route) =>
            route.fulfill({
              status: 503,
              json: { error: "Room list unavailable" }
            }),
          { times: 1 }
        );
        const roomList = toy.waitForResponse((response) => response.url() === base + "/api/rooms" && response.ok());
        await page.getByRole("button", { name: "End maintenance" }).click();
        await expect(page.getByText("Maintenance active")).toHaveCount(0);
        for (const tab of [toy, config, editor]) await expect(notice(tab)).toHaveCount(0, { timeout: 12000 });
        await roomList;
        await expect(config.getByRole("button", { name: /Wiki.*Switched off/ })).toBeVisible();
        const alert = config.getByRole("alert");
        await expect(alert).toContainText("Room list unavailable");
        await expect(notes).toHaveValue("Unpublished NPC notes");
        await alert.getByRole("button", { name: "Retry" }).click();
        await expect(alert).toHaveCount(0);
        await expect(notes).toHaveValue("Unpublished NPC notes");
        const npcs = await gm.request.get(base + "/api/rooms/" + room.id + "/npcs");
        expect((await npcs.json()).custom[0].notes).toBe("");
        await expect(wiki).toHaveCount(0);
        await expect(toy.getByText(/Couldn’t refresh your tables/)).toHaveCount(0);
        expect(errors).toEqual([]);
        await expect(chat).toHaveValue("An unfinished message");
        await expect(name).toHaveValue("An unfinished name");
        await toy.getByRole("button", { name: "Send message" }).click();
        await expect(toy.locator(".message-list").getByText("An unfinished message")).toBeVisible();
      } finally {
        await gm.close();
        await visitor.close();
      }
    },
    { withTablesServer: true }
  );
});
