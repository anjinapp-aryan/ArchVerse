import { expect, test, type Page } from "@playwright/test";

const PLAYBACK_DRAW_CALL_BUDGET = 415;

/**
 * Samples the renderer's draw calls on every animation frame for `durationMs`
 * and returns the max/min plus the distinct `data-draw-calls` values the
 * (learner-hidden) stats readout published during the same window.
 */
async function sampleDrawCalls(page: Page, durationMs: number) {
  return page.evaluate(
    (ms) =>
      new Promise<{ max: number; min: number; samples: number; attrMax: number }>(
        (resolve) => {
          const eng = (
            window as unknown as {
              __archverseEngine?: {
                getRenderStats: () => { calls: number };
              };
            }
          ).__archverseEngine;
          const statsEl = document.querySelector('[data-testid="viewport-stats"]');
          let max = 0;
          let min = Number.POSITIVE_INFINITY;
          let attrMax = 0;
          let samples = 0;
          const start = performance.now();
          const tick = () => {
            const calls = eng?.getRenderStats().calls ?? 0;
            if (calls > 0) {
              max = Math.max(max, calls);
              min = Math.min(min, calls);
              samples++;
            }
            const attr = Number(statsEl?.getAttribute("data-draw-calls") ?? 0);
            attrMax = Math.max(attrMax, attr);
            if (performance.now() - start < ms) {
              requestAnimationFrame(tick);
            } else {
              resolve({ max, min, samples, attrMax });
            }
          };
          requestAnimationFrame(tick);
        }
      ),
    durationMs
  );
}

test.describe("Phase B playback draw-call budget & LLD live flow", () => {
  test("Request Journey stays within the draw-call budget for the whole playback, incl. the recap", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/lesson");
    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );

    const rest = await sampleDrawCalls(page, 600);
    expect(rest.max).toBeLessThanOrEqual(PLAYBACK_DRAW_CALL_BUDGET);

    // Full 24s lesson at 2x speed (~12s wall clock), sampling every frame.
    await page
      .getByRole("group", { name: "Playback Speed" })
      .getByRole("button", { name: /^2/ })
      .click();
    await page.getByRole("button", { name: "Play Timeline" }).click();
    const playback = await sampleDrawCalls(page, 12_800);
    console.log("[ArchVerse Phase B] Request Journey playback draw calls:", {
      rest: rest.max,
      ...playback,
    });
    expect(playback.samples).toBeGreaterThan(30);
    expect(playback.max).toBeLessThanOrEqual(PLAYBACK_DRAW_CALL_BUDGET);
    expect(playback.attrMax).toBeLessThanOrEqual(PLAYBACK_DRAW_CALL_BUDGET);

    // End-of-lesson recap (every hop highlighted) is the worst case.
    await page
      .getByTestId("lesson-timeline-chapters")
      .getByRole("button", { name: /C11:/i })
      .click();
    const recap = await sampleDrawCalls(page, 1_500);
    expect(recap.max).toBeLessThanOrEqual(PLAYBACK_DRAW_CALL_BUDGET);
    await expect(page.getByTestId("viewport-stats")).toHaveAttribute(
      "data-draw-calls",
      /^\d+$/
    );
    const attrCalls = Number(
      await page.getByTestId("viewport-stats").getAttribute("data-draw-calls")
    );
    expect(attrCalls).toBeLessThanOrEqual(PLAYBACK_DRAW_CALL_BUDGET);

    expect(errors).toEqual([]);
  });

  test("Microservice Internals LLD lights the active hop and accents its pill badge during playback", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/lesson");
    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");

    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:order-service");
    await page.getByTestId("lld-drilldown-button").click();
    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-microservice"
    );

    await page.getByRole("button", { name: "Play Timeline" }).click();

    // A projected internal hop lights up and its badge takes the accent.
    await expect(
      page.locator('[data-testid="viewport-node-badges"] [data-badge-active="true"]').first()
    ).toBeVisible({ timeout: 15_000 });

    const lld = await sampleDrawCalls(page, 3_000);
    console.log("[ArchVerse Phase B] LLD playback draw calls:", lld);
    expect(lld.max).toBeLessThanOrEqual(PLAYBACK_DRAW_CALL_BUDGET);
  });
});
