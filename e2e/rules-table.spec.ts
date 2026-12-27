import { expect, test } from "@playwright/test";
import { prepareTable } from "./setup";

test("dense rules tables scroll locally and keep die headings on one line on phones", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const system = await prepareTable(page.request);
  const created = await page.request.post("/api/rooms", { data: { name: "Rules Layout", system } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).room;
  // Supply a reference table directly so the server doesn't substitute a roll button.
  await page.route(`**/api/rooms/${id}/rules`, (route) =>
    route.fulfill({
      contentType: "text/markdown",
      body: [
        "## Travel",
        "",
        "| D66 | Terrain feature | Encounter details | D6 | Complication | Weather effect |",
        "| --- | --- | --- | --- | --- | --- |",
        "| 11 | An abandoned watchtower | A stranger carrying a bundle of maps | 1 | The road ahead has washed away | Dense fog descends across the valley |"
      ].join("\n")
    })
  );

  async function checkTable() {
    const table = page.getByRole("region", { name: "Rules table" });
    await expect(table).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Header cells share a row height. Measure the text itself to catch split letters.
    const lines = await table.getByRole("columnheader", { name: /^D66?$/ }).evaluateAll((headers) =>
      headers.map((header) => {
        const range = document.createRange();
        range.selectNodeContents(header);
        return range.getClientRects().length;
      })
    );
    expect(lines).toEqual([1, 1]);
    await table.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    expect(await page.locator(".rules-reading").evaluate((reader) => reader.scrollWidth <= reader.clientWidth)).toBe(
      true
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }

  await page.goto(`/rules/${system}?room=${id}`);
  await checkTable();
  await page.goto(`/?room=${id}`);
  await page.locator(".mobile-tabs").getByRole("button", { name: "Scene", exact: true }).click();
  await page.getByRole("button", { name: "Rules", exact: true }).click();
  await checkTable();
});
