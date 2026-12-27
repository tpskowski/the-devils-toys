import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { DEFAULT_DICE_PREFERENCES } from "../shared/src/dice-3d";
import { FIXTURE_SYSTEM, bundleSystemRepo } from "../scripts/harness.mjs";

/** All specs share one server; each browser gets its own authenticated session. */
export async function prepareTable(request: APIRequestContext) {
  const credentials = { username: "BrowserTestGM", password: "browser-test-password" };
  const setup = await request.post("/api/setup", { data: credentials });
  expect([201, 409]).toContain(setup.status());
  if (setup.status() === 409) {
    expect((await request.post("/api/login", { data: credentials })).status()).toBe(200);
  }
  // Browser contexts are isolated, but this GM account is shared in the database.
  // Reset preferences before each scenario, including after an earlier failure.
  expect((await request.put("/api/me/dice", { data: DEFAULT_DICE_PREFERENCES })).ok()).toBe(true);
  const { id: system, zip } = await bundleSystemRepo(FIXTURE_SYSTEM);
  const installed = await request.post("/api/admin/systems", {
    multipart: { bundle: { name: `${system}.devilsystem.zip`, mimeType: "application/zip", buffer: zip } }
  });
  expect([200, 201]).toContain(installed.status());
  return system;
}

// Navigation closes automatically five seconds after opening a room. Wait
// for both column transitions before measuring any absolute coordinates.
export async function waitForRoomLayout(page: Page) {
  const workspace = page.locator(".workspace.rail-collapsed");
  await expect(workspace).toBeVisible({ timeout: 10_000 });
  await workspace.evaluate(async (root) => {
    const layout = [root, ...root.querySelectorAll(".table-grid")];
    await Promise.all(layout.flatMap((el) => el.getAnimations().map((animation) => animation.finished)));
  });
}
