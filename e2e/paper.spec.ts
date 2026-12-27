import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("Paper keeps navigation reachable in landscape and chat controls above tablet messages", async ({ page }) => {
  const system = await prepareTable(page.request);
  const created = await page.request.post("/api/rooms", { data: { name: "Paper layout", system, theme: "paper" } });
  expect(created.ok()).toBe(true);
  const { room } = await created.json();
  for (let i = 0; i < 10; i++) {
    const posted = await page.request.post(`/api/rooms/${room.id}/messages`, { data: { body: `Message ${i}` } });
    expect(posted.ok()).toBe(true);
  }

  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto(`/?room=${room.id}`);
  await expect(page.locator(".workspace.theme-paper .table-shell")).toBeVisible();
  // Tap the exposed backdrop and reopen manually to cancel the automatic collapse.
  await page.getByRole("button", { name: "Close menu" }).click({ position: { x: 540, y: 160 } });
  await page.getByRole("button", { name: "Toggle rooms" }).click();
  const rail = page.locator(".rail-open");
  for (const selector of [".room-link.room-active", ".account-chip", ".new-room"]) {
    const link = rail.locator(selector);
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport({ ratio: 0.95 });
  }

  await page.setViewportSize({ width: 1024, height: 768 });
  const history = page.locator(".message-list");
  await expect(history.locator(".message time")).toHaveCount(10);
  const actions = page.locator(".chat-clear-actions");
  const buttons = actions.getByRole("button");
  await expect(buttons).toHaveCount(2);
  // Measure both controls in one layout pass while the rail resizes.
  const gap = await buttons.evaluateAll(
    ([first, second]) => second.getBoundingClientRect().left - first.getBoundingClientRect().right
  );
  expect(gap).toBeGreaterThan(0);
  for (const end of [false, true]) {
    await history.evaluate((node, end) => {
      node.scrollTop = end ? node.scrollHeight : 0;
    }, end);
    const button = await actions.boundingBox();
    const list = await history.boundingBox();
    expect(button!.y + button!.height).toBeLessThanOrEqual(list!.y);
    expect(await history.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
});
