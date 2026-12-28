import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("Jacaranda shows the recorded pair and keeps the GM composer above mobile navigation", async ({ page }) => {
  const system = await prepareTable(page.request);
  const created = await page.request.post("/api/rooms", {
    data: { name: "La Rosa Querida", system, theme: "jacaranda" }
  });
  expect(created.ok()).toBe(true);
  const { room } = await created.json();
  const send = async (body: string) => {
    const response = await page.request.post(`/api/rooms/${room.id}/messages`, { data: { body } });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  for (let i = 0; i < 10; i++) await send(`Message ${i}`);
  await send("/roll 3d6");
  const recorded: number[] = [];
  for (const expression of ["2d6+1", "2d6-1", "2d6"]) {
    const { diceAnimations } = await send("/roll " + expression);
    const [animation] = diceAnimations;
    expect(animation.appearance.texture).toBe("ciruela-v1");
    recorded.push(...animation.dice.map((die: { value: number }) => die.value));
  }

  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto(`/?room=${room.id}`);
  await expect(page.locator(".workspace.theme-jacaranda .table-shell")).toBeVisible();
  // Reopen manually to keep the mobile rail from closing on its own.
  await page.getByRole("button", { name: "Close menu" }).click({ position: { x: 540, y: 160 } });
  await page.getByRole("button", { name: "Toggle rooms" }).click();
  for (const selector of [".room-link.room-active", ".account-chip", ".new-room"]) {
    const control = page.locator(".rail-open").locator(selector);
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 0.95 });
  }
  await page.setViewportSize({ width: 320, height: 650 });
  const pair = page.locator(".ciruela-pair");
  await expect(pair).toHaveCount(3);
  const values = await pair
    .locator("i")
    .evaluateAll((icons) => icons.map((icon) => 1 + parseFloat(getComputedStyle(icon).backgroundPositionX) / 20));
  expect(values).toEqual(recorded);
  const composer = await page.locator(".chat-form").boundingBox();
  const tabs = await page.locator(".mobile-tabs").boundingBox();
  expect(composer!.y + composer!.height).toBeLessThanOrEqual(tabs!.y + 1);
  await expect(page.locator(".jacaranda-chat-heading .chat-clear")).toBeInViewport();
  expect(await page.locator(".table-header").evaluate((header) => header.scrollWidth <= header.clientWidth)).toBe(true);
});

test("Jacaranda uses room roles and the roller's recorded dice for live chat and history", async ({
  page,
  browser
}) => {
  const system = await prepareTable(page.request);
  const created = await page.request.post("/api/rooms", {
    data: { name: "El Sabor del Amor", system, theme: "jacaranda" }
  });
  const { room } = await created.json();
  const path = `/api/rooms/${room.id}`;
  const { invitation } = await (
    await page.request.post(`${path}/invitations`, { data: { username: `Jac${randomUUID().slice(0, 8)}` } })
  ).json();
  const player = await browser.newContext({ baseURL: new URL(created.url()).origin });
  try {
    const redeemed = await player.request.post(`/api/invitations/${invitation.token}/redeem`, {
      data: { password: "player-test-password" }
    });
    expect(redeemed.ok()).toBe(true);
    expect((await player.request.post(`${path}/characters`, { data: { name: "♥ Ana", sheet: {} } })).ok()).toBe(true);
    await page.request.post(`${path}/messages`, { data: { body: "Welcome" } });
    await player.request.post(`${path}/messages`, { data: { body: "Hola" } });
    await page.goto(`/?room=${room.id}`);
    const chat = page.locator(".message-chat");
    await expect(chat.filter({ hasText: "Welcome" })).toHaveAttribute("data-gm", "true");
    const ana = chat.filter({ hasText: "Hola" });
    await expect(ana.locator("strong")).toContainText("♥ Ana");
    await expect(ana).not.toHaveAttribute("data-gm");
    await expect(ana).toHaveAttribute("data-initial", "A");
    await expect(ana.locator("p")).toHaveCSS("font-style", "normal");

    expect((await player.request.patch("/api/me/dice", { data: { theme: "digital" } })).ok()).toBe(true);
    const { diceAnimations } = await (
      await player.request.post(`${path}/messages`, { data: { body: "/roll 2d6-1" } })
    ).json();
    const faces = diceAnimations[0].dice.map((die: { value: number }) => String(die.value));
    const pair = page.locator(".chat-dice-pair");
    await expect(pair.locator("i")).toHaveText(faces);
    await expect(pair.locator("i").first()).toHaveCSS("background-color", "rgb(40, 91, 115)");

    expect((await player.request.patch("/api/me/dice", { data: { theme: "room" } })).ok()).toBe(true);
    expect((await page.request.patch(path, { data: { dice3dTheme: "paper" } })).ok()).toBe(true);
    const roomRoll = await player.request.post(`${path}/rolls`, { data: { expression: "2d6" } });
    const {
      message,
      diceAnimations: [animation]
    } = await roomRoll.json();
    expect(message.dicePair.appearance.texture).toBe("play-v1");
    expect(message.dicePair.values).toEqual(animation.dice.map((die: { value: number }) => die.value));
    expect((await page.request.patch(path, { data: { dice3dEnabled: false } })).ok()).toBe(true);
    const disabled = await player.request.post(`${path}/rolls`, { data: { expression: "2d6" } });
    expect(disabled.ok()).toBe(true);
    await page.reload();
    await expect(page.locator(".message-roll")).toHaveCount(3);
    await expect(pair).toHaveCount(2);
    await expect(pair.first().locator("i")).toHaveText(faces);
    await expect(pair.last().locator("i").first()).toHaveCSS("background-image", /play-v1/);
    await expect(page.locator(".message-roll").last().locator(".chat-dice-pair")).toHaveCount(0);
  } finally {
    await player.close();
  }
});
