import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("shared history determines room order, including live messages and reopening the rail", async ({ page }) => {
  const system = await prepareTable(page.request);
  async function create(name: string) {
    const result = await page.request.post("/api/rooms", { data: { system, name } });
    expect(result.ok()).toBe(true);
    return (await result.json()).room;
  }
  const first = await create("Zebra room");
  const second = await create("Apple room");
  const empty = await create("Brand new room");
  async function send(id: number) {
    expect((await page.request.post(`/api/rooms/${id}/messages`, { data: { body: "Hello" } })).ok()).toBe(true);
  }
  await send(second.id);
  await send(first.id);
  const secret = await page.request.post(`/api/rooms/${second.id}/rolls`, {
    data: { expression: "1d6", invisible: true }
  });
  expect(secret.ok()).toBe(true);
  const { rooms } = await (await page.request.get("/api/rooms")).json();
  expect(rooms.slice(0, 2).map((r: { id: number }) => r.id)).toEqual([first.id, second.id]);
  expect(rooms.findIndex((r: { id: number }) => r.id === empty.id)).toBeGreaterThan(1);

  await page.goto(`/?room=${second.id}`);
  const top = page.locator(".rail-rooms .room-link-name").first();
  await expect(top).toHaveText(first.name);
  await expect(page.locator(".message-private")).toHaveCount(1);
  await page.locator(".account-chip").focus();
  await send(second.id);
  await expect(top).toHaveText(second.name);
  await page.getByRole("button", { name: "Collapse left navigation" }).click();
  await send(first.id);
  await page.getByRole("button", { name: "Expand left navigation" }).click();
  await expect(top).toHaveText(first.name);
});

test("More rooms fits the available rail height and searches all active rooms", async ({ page }) => {
  const system = await prepareTable(page.request);
  const response = await page.request.post("/api/rooms", {
    data: { name: "The Desert Moon of Karth", system, theme: "used" }
  });
  const { room } = await response.json();
  const rooms = Array.from({ length: 24 }, (_, i) => ({
    ...room,
    id: room.id + i + 1,
    slug: `other-${i}`,
    name: `Long campaign name ${i}`,
    theme: i % 2 ? "christmas-town" : "paper",
    archived: i === 23
  }));
  await page.route("**/api/rooms", (route) => route.fulfill({ json: { rooms: [room, ...rooms] } }));
  await page.setViewportSize({ width: 900, height: 540 });
  await page.goto(`/?room=${room.id}`);
  await expect(page.locator(".workspace.theme-used .table-shell")).toBeVisible();
  const rail = page.locator(".rail");
  const account = rail.locator(".account-chip");
  const links = rail.locator(".rail-rooms > .room-list > a");
  const more = page.getByRole("button", { name: "More rooms" });
  const fits = () => page.evaluate(() => window.scrollY === 0 && document.documentElement.scrollHeight === innerHeight);
  await rail.getByRole("button", { name: "Collapse left navigation" }).click();
  await expect(rail).toHaveCSS("opacity", "0");
  await page.getByRole("button", { name: "Expand left navigation" }).click();
  await expect(more).toBeInViewport({ ratio: 1 });
  await expect(account).toBeInViewport({ ratio: 1 });
  await expect.poll(fits).toBe(true);
  const short = await links.count();
  expect(short).toBeGreaterThan(0);
  expect(short).toBeLessThan(24);
  await page.setViewportSize({ width: 900, height: 840 });
  await expect.poll(() => links.count()).toBeGreaterThan(short);
  await more.click();
  const picker = page.getByRole("dialog", { name: "All rooms" });
  await expect(picker.getByRole("link")).toHaveCount(24);
  await expect(picker.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("CAMPAIGN NAME 22");
  await expect(picker.getByRole("link")).toHaveAttribute("href", "/rooms/other-22");
  await picker.getByRole("button", { name: "Close" }).click();
  await expect(more).toBeFocused();
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(links).toHaveCount(1);
  const body = rail.locator(".rail-body");
  await body.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await expect(more).not.toBeInViewport();
  await rail.getByRole("button", { name: "Collapse left navigation" }).click();
  await page.getByRole("button", { name: "Toggle rooms" }).click();
  await expect(links.first()).toBeInViewport({ ratio: 1 });
  await expect(more).toBeInViewport({ ratio: 1 });
  await more.click();
  await expect(picker.getByRole("searchbox")).toBeFocused();
  await expect(picker.getByRole("link")).toHaveCount(24);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await account.click();
  await expect(rail.getByRole("link", { name: "API Keys" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  expect(await fits()).toBe(true);
});

test("players see only joined rooms and need no picker when all fit", async ({ page, browser, baseURL }) => {
  const system = await prepareTable(page.request);
  const credentials = { username: "RailPlayer", password: "room-rail-password" };
  const result = await page.request.post("/api/management/players", { data: credentials });
  const { player } = await result.json();
  for (let i = 1; i <= 6; i++) {
    const created = await page.request.post("/api/rooms", { data: { name: "Campaign " + i, system } });
    const { room } = await created.json();
    expect((await page.request.put(`/api/management/players/${player.id}/rooms/${room.id}`)).ok()).toBe(true);
    if (i === 2)
      expect((await page.request.post(`/api/rooms/${room.id}/messages`, { data: { body: "Welcome!" } })).ok()).toBe(
        true
      );
  }
  const seat = await browser.newPage({ baseURL, viewport: { width: 1024, height: 780 } });
  try {
    expect((await seat.request.post("/api/login", { data: credentials })).ok()).toBe(true);
    await seat.goto("/");
    const rail = seat.locator(".rail");
    const more = rail.getByRole("button", { name: "More rooms" });
    await expect(rail.locator(".room-link-name")).toHaveText([
      "Campaign 2",
      "Campaign 6",
      "Campaign 5",
      "Campaign 4",
      "Campaign 3",
      "Campaign 1"
    ]);
    await expect(more).toHaveCount(0);
    await expect(rail.locator(".new-room, .rail-tools")).toHaveCount(0);
    await seat.setViewportSize({ width: 1024, height: 490 });
    await expect(more).toBeInViewport({ ratio: 1 });
    await more.click();
    await expect(seat.getByRole("dialog").getByRole("link")).toHaveCount(6);
  } finally {
    await seat.close();
  }
});
