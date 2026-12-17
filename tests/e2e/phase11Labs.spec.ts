import { expect, test, type Page } from "@playwright/test";

const LABS = ["caching-lab", "cache-eviction-lab", "database-deadlock-lab"] as const;

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

async function metricText(page: Page): Promise<string> {
  return (await page.getByTestId("lab-telemetry-panel").innerText()).replace(/\s+/g, " ");
}

test.describe("Phase 11 interactive labs", () => {
  test("labs index lists the three flagship labs", async ({ page }) => {
    await page.goto("/labs");
    for (const id of LABS) {
      await expect(page.getByTestId(`lab-card-${id}`)).toBeVisible();
    }
  });

  for (const labId of LABS) {
    test(`${labId}: plays, reacts to chaos, resets deterministically`, async ({ page }, testInfo) => {
      const errors = collectConsoleErrors(page);
      await page.goto(`/labs/${labId}`);
      await expect(page.getByTestId("lab-workspace")).toBeVisible();
      await expect(page.getByTestId("schematic-2d-viewport")).toBeVisible();
      await expect(page.getByTestId("lab-control-deck")).toBeVisible();

      // Seek to 40% of the run via keyboard on the scrubber (deterministic, no wall clock).
      const scrubber = page.getByTestId("lab-scrubber");
      await scrubber.focus();
      for (let i = 0; i < 4; i++) await page.keyboard.press("PageUp");
      const beforeChaos = await page.getByTestId("lab-time").innerText();
      expect(beforeChaos).not.toMatch(/^0\.00s/);

      // Fire the first chaos trigger, then jump to the end.
      const chaos = page.locator('[data-testid^="lab-chaos-"]').first();
      await chaos.click();
      await scrubber.focus();
      await page.keyboard.press("End");
      const withChaos = await metricText(page);
      await page.screenshot({ path: testInfo.outputPath(`${labId}-after-chaos.png`), fullPage: true });

      // Reset to baseline and replay to the end twice: identical metrics.
      await page.getByTestId("lab-reset").click();
      await scrubber.focus();
      await page.keyboard.press("End");
      const baselineA = await metricText(page);
      await page.keyboard.press("Home");
      await page.keyboard.press("End");
      const baselineB = await metricText(page);
      expect(baselineA).toBe(baselineB);
      expect(withChaos).not.toBe(baselineA);

      // Playback advances the clock.
      await page.keyboard.press("Home");
      await page.getByTestId("lab-play").click();
      await expect(page.getByTestId("lab-time")).not.toHaveText(/^0\.00s/, { timeout: 5_000 });
      await page.getByTestId("lab-play").click();

      // Node inspection from the 2D schematic.
      await page.locator('[data-testid^="schematic-node-"]').first().click();
      await expect(page.getByTestId("lab-node-inspector")).toBeVisible();

      expect(errors).toEqual([]);
    });
  }

  test("guided experiment highlights its control and enables baseline comparison", async ({ page }) => {
    await page.goto("/labs/caching-lab");
    const card = page.locator('[data-testid^="lab-experiment-"]').first();
    await card.getByRole("button", { name: "Run vs baseline" }).click();
    await expect(page.locator('[data-testid^="lab-highlight-"]')).toHaveCount(1);
    await expect(page.getByTestId("lab-compare-toggle")).toBeChecked();
  });

  test("mobile viewport renders the schematic without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/labs/database-deadlock-lab");
    await expect(page.getByTestId("schematic-2d-viewport")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
