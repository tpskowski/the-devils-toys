import { expect, test } from "@playwright/test";
import { runSmoke } from "../scripts/harness.mjs";

// Maintenance is instance-wide. Use a dedicated pair of servers so a failure
// cannot leave the other browser specs locked out of their shared database.
test("both applications cover open editors and restore drafts after maintenance", async ({ browser, page }) => {
  test.setTimeout(120_000);
  await runSmoke(
    "Maintenance browser test",
    async ({ base, tablesBase, setup, json }) => {
      const password = "maintenance-test-password";
      const admin = await setup("BrowserAdmin", password);
      const credentials = { username: "BrowserGM", password };
      const create = async (username: string, role: string) =>
        (
          await json(
            "/api/accounts",
            { method: "POST", headers: admin.headers, body: JSON.stringify({ username, password, role }) },
            201
          )
        ).body.account;
      const resetUrl = async (id: number) => {
        const reset = await json(`/api/management/players/${id}/password-reset`, {
          method: "POST",
          headers: admin.headers
        });
        return base + "/reset-password#token=" + reset.body.token;
      };
      const gmReset = await resetUrl((await create(credentials.username, "gm")).id);
      const adminReset = await resetUrl((await create("BackupAdmin", "admin")).id);
      const gm = await browser.newContext();
      const visitor = await browser.newContext({ viewport: { width: 375, height: 760 } });
      try {
        expect(
          (await page.request.post(base + "/api/login", { data: { username: admin.account.username, password } })).ok()
        ).toBe(true);
        expect((await gm.request.post(base + "/api/login", { data: credentials })).ok()).toBe(true);
        const created = await gm.request.post(base + "/api/rooms", { data: { name: "Draft Room", system: "toybox" } });
        expect(created.status()).toBe(201);
        const toy = await gm.newPage();
        await toy.goto(base);
        await toy.getByRole("link", { name: "Open Draft Room, Game master" }).click();
        const chat = toy.getByLabel("Chat message");
        await chat.fill("An unfinished message");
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
        for (const tab of [toy, editor]) {
          await expect(notice(tab)).toContainText(reason, { timeout: 12000 });
          await tab.keyboard.press("Escape");
          await expect(notice(tab)).toBeVisible();
        }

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
        await guest.getByLabel("Username").fill(admin.account.username);
        await guest.getByLabel("Password").fill(password);
        await guest.getByRole("button", { name: "Sign in" }).click();
        await expect(guest.getByText("Maintenance active")).toBeVisible();
        await expect(guest.getByRole("button", { name: "New set" })).toBeVisible();

        await page.getByRole("button", { name: "End maintenance" }).click();
        await expect(page.getByText("Maintenance active")).toHaveCount(0);
        for (const tab of [toy, editor]) await expect(notice(tab)).toHaveCount(0, { timeout: 12000 });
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
