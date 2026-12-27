import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("a first join reconciles rolls cleared after the initial history read", async ({ page }) => {
  test.setTimeout(60_000);
  const system = await prepareTable(page.request);
  const created = await page.request.post("/api/rooms", { data: { name: "Delayed Join", system } });
  const room = `/api/rooms/${(await created.json()).room.id}`;
  const roll = await page.request.post(`${room}/rolls`, { data: { expression: "1d6", invisible: true } });
  expect(roll.status()).toBe(201);

  let join: (() => void) | undefined;
  await page.routeWebSocket("**/ws", (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (JSON.parse(message.toString()).type === "join") join = () => server.send(message);
      else server.send(message);
    });
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Open Delayed Join, Game master" }).click();
  await expect(page.locator(".message-private")).toHaveCount(1);
  await expect.poll(() => Boolean(join)).toBe(true);
  const preview = await page.request.get(`${room}/private-rolls/clear-preview`);
  const cleared = await page.request.delete(`${room}/private-rolls`, {
    data: { ...(await preview.json()), confirm: true }
  });
  expect(cleared.status()).toBe(204);
  join!();
  await expect(page.locator(".message-private")).toHaveCount(0);
});

test("GM reviews private and invisible rolls separately from public chat, including after reconnect", async ({
  page,
  browser,
  baseURL
}) => {
  test.setTimeout(60_000);
  const system = await prepareTable(page.request);
  const created = await page.request.post("/api/rooms", { data: { name: "History Room", system } });
  const room = `/api/rooms/${(await created.json()).room.id}`;
  const invitation = await page.request.post(`${room}/invitations`, { data: { username: "HistoryPlayer" } });
  const token = (await invitation.json()).invitation.token;
  const player = await browser.newContext({ baseURL });
  try {
    const redeemed = await player.request.post(`/api/invitations/${token}/redeem`, {
      data: { password: "history-password" }
    });
    expect(redeemed.ok()).toBe(true);
    const rollPrivately = async () => {
      const response = await player.request.post(`${room}/rolls`, { data: { expression: "1d20", private: true } });
      expect(response.status()).toBe(201);
    };
    expect((await page.request.post(`${room}/messages`, { data: { body: "Public note" } })).ok()).toBe(true);
    await rollPrivately();
    expect((await page.request.post(`${room}/rolls`, { data: { expression: "1d6", invisible: true } })).ok()).toBe(
      true
    );

    // Simulate a player missing the cleanup while disconnected. The next join
    // must refresh that player's chat even without a full page reload.
    const viewer = await player.newPage();
    let missedClear = false;
    await viewer.routeWebSocket("**/ws", (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (JSON.parse(message.toString()).type === "private-rolls-cleared") {
          missedClear = true;
          void socket.close();
          void server.close();
        } else socket.send(message);
      });
    });
    await viewer.goto("/");
    await viewer.getByRole("link", { name: "Open History Room, Player" }).click();
    await expect(viewer.locator(".message-private")).toHaveCount(1);
    await expect(viewer.getByRole("button", { name: /Clear private rolls/ })).toHaveCount(0);
    await page.goto("/");
    await page.getByRole("link", { name: "Open History Room, Game master" }).click();
    await expect(page.locator(".message-private")).toHaveCount(2);

    const review = page.getByRole("button", { name: /Clear private rolls/ });
    const dialog = page.getByRole("dialog", { name: "Clear private rolls?" });
    const confirm = dialog.getByRole("button", { name: "Delete private and invisible results" });
    await review.click();
    await expect(dialog).toContainText("1 private result and 1 invisible result from History Room");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(review).toBeFocused();
    expect((await (await page.request.get(`${room}/private-rolls`)).json()).rolls).toHaveLength(2);

    await review.click();
    await expect(confirm).toBeVisible();
    await rollPrivately();
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText("Review the counts again");
    await expect(confirm).toHaveCount(0);
    await expect(page.locator(".message-private")).toHaveCount(3);
    await dialog.getByRole("button", { name: "Review again" }).click();
    await expect(dialog).toContainText("2 private results and 1 invisible result from History Room");
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".message-private")).toHaveCount(0);
    await expect(page.getByText("Public note")).toBeVisible();
    await expect.poll(() => missedClear).toBe(true);
    await expect(viewer.locator(".message-private")).toHaveCount(0, { timeout: 10000 });
    await expect(viewer.getByText("Public note")).toBeVisible();
    await expect(viewer.getByText("Rolled privately")).toHaveCount(2);

    await review.click();
    await expect(dialog).toContainText("no private or invisible results");
    await expect(confirm).toHaveCount(0);
    await page.keyboard.press("Escape");
    await rollPrivately();
    await expect(page.locator(".message-private")).toHaveCount(1);
    page.once("dialog", (prompt) => prompt.accept());
    await page.getByRole("button", { name: "Clear chat permanently" }).click();
    await expect(page.getByText("Public note")).toHaveCount(0);
    await expect(page.locator(".message-private")).toHaveCount(1);
    await review.click();
    await expect(dialog).toContainText("1 private result and 0 invisible results from History Room");
  } finally {
    await player.close();
  }
});
