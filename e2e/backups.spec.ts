import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("an administrator can rehearse a room recovery, queue it and cancel it", async ({ page }) => {
  const system = await prepareTable(page.request);
  const name = "Backup rehearsal";
  const created = await page.request.post("/api/rooms", { data: { system, name } });
  expect(created.status()).toBe(201);
  const { room } = await created.json();
  await page.goto("/");
  await page.getByRole("link", { name: "Management Setup & systems" }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Backups").click();
  const workspace = page.locator(".backup-workspace");
  await expect(workspace.getByText("No schedule")).toBeVisible();
  await workspace.getByLabel("Label", { exact: true }).fill("First session");
  await button("Create backup").click();
  await button("Verify & preview").click();
  await expect(workspace.getByText("Verified on a separate copy")).toBeVisible();
  await expect(button("Restore server…")).toBeEnabled();
  await button("Download").click();
  await workspace.getByLabel("Administrator password").fill("browser-test-password");
  const download = page.waitForEvent("download");
  await button("Start download").click();
  const archive = await download;
  expect(archive.suggestedFilename()).toMatch(/\.tdtbackup\.zip$/);
  expect(await archive.failure()).toBeNull();
  await workspace.getByLabel("Restore scope").selectOption(String(room.id));
  await expect(button("Restore room…")).toBeEnabled();
  await expect(workspace.getByText(/Current membership/)).toBeVisible();
  await expect(button("Restore server…")).toHaveCount(0);
  await workspace.getByLabel("Recovery scope").selectOption(String(room.id));
  await expect(workspace.getByLabel("Backup profile")).toHaveValue("differential");
  await expect(workspace.getByText(/contains private data for the whole server/)).toBeVisible();
  await workspace.getByLabel("Label", { exact: true }).fill("Before the battle");
  await button("Save room point").click();
  await expect(workspace.getByText("Before the battle", { exact: true })).toBeVisible();
  await expect(workspace.getByText(/Keep both archives/)).toBeVisible();
  await button("Verify & preview").click();
  await expect(button("Restore room…")).toBeEnabled();
  await expect(workspace.getByLabel("Restore scope")).toHaveCount(0);
  await button("Restore room…").click();
  await workspace.getByLabel("Administrator password").fill("browser-test-password");
  await button("Queue restore").click();
  await expect(workspace.getByText("Restore queued for room " + room.id)).toBeVisible();
  await button("Cancel restore").click();
  await expect(workspace.getByText("Restore cancelled.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await expect.poll(overflow).toBe(0);
  await button("Schedule").click();
  await expect(workspace.getByLabel("Enable schedule")).not.toBeChecked();
  await expect(workspace.getByRole("group", { name: "daily" }).getByLabel("Job")).toHaveValue("differential");
  await expect(workspace.getByRole("group", { name: "weekly" }).getByLabel("Job")).toHaveValue("full");
  await expect.poll(overflow).toBe(0);
  await button("Activity").click();
  await expect(workspace.getByText(/Cancelled pending restore/)).toBeVisible();
});

test("a GM has no backup controls or API access even for a room they created", async ({ page }) => {
  const system = await prepareTable(page.request);
  const credentials = { username: "BackupRoomGM", password: "room-check-password" };
  const gm = await page.request.post("/api/accounts", { data: { ...credentials, role: "gm" } });
  expect(gm.status()).toBe(201);
  await page.context().clearCookies();
  expect((await page.request.post("/api/login", { data: credentials })).status()).toBe(200);
  const created = await page.request.post("/api/rooms", { data: { name: "GM's room", system } });
  expect(created.status()).toBe(201);
  const { room } = await created.json();
  await page.goto("/management");
  await expect(page.getByRole("navigation", { name: "Management sections" })).toBeVisible();
  await expect(page.locator(".management-workspace").getByText("GM's room", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Backups", exact: true })).toHaveCount(0);
  expect((await page.request.get("/api/admin/backups")).status()).toBe(403);
  expect(
    (await page.request.post("/api/admin/backups", { data: { profile: "differential", roomId: room.id } })).status()
  ).toBe(403);
});
