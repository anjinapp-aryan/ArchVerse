import * as fs from "node:fs";
import * as path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const ENV_SCREENSHOT_DIR = process.env.ARCHVERSE_SCREENSHOT_DIR;

async function waitForAnimationFrames(page: Page, count = 4): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let remaining = frames;
        const step = () => {
          remaining -= 1;
          if (remaining <= 0) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

test.describe("ArchVerse Phase 4 Visual QA, Render Stats & Inspection Screenshots", () => {
  test("verifies Distributed Web Platform render stats, rAF deltas under playback+explode+X-Ray, and captures 5 visual QA screenshots", async ({
    page,
  }, testInfo) => {
    // Software-WebGL CI runners render far slower than local GPUs.
    test.setTimeout(90_000);
    const screenshotDir = ENV_SCREENSHOT_DIR ?? testInfo.outputPath("screenshots");
    fs.mkdirSync(screenshotDir, { recursive: true });

    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?scene=demo-distributed-web-platform");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    const inspectionPanel = page.getByTestId("inspection-panel");
    const telemetryRail = page.getByTestId("telemetry-rail");
    const canvas = viewportMount.locator("canvas");

    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "demo-distributed-web-platform"
    );
    await expect(canvas).toHaveCount(1);
    await expect(inspectionPanel).toContainText("16P · 21L");

    // Wait for first settled render stats
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const eng = (
            window as unknown as {
              __archverseEngine?: { getDrawCalls: () => number };
            }
          ).__archverseEngine;
          return eng?.getDrawCalls() ?? 0;
        })
      )
      .toBeGreaterThan(0);

    // 1. Verify window.__archverseEngine.getRenderStats()
    const diagnostics = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            getStatus: () => string;
            getActiveSceneId: () => string | null;
            getRenderStats: () => {
              calls: number;
              triangles: number;
              geometries: number;
              textures: number;
              programs: number;
              frameTimeMs: number;
              fps: number;
            };
            getTrackedCounts: () => { engine: number; scene: number };
          };
        }
      ).__archverseEngine;
      if (!eng) return null;
      return {
        status: eng.getStatus(),
        activeSceneId: eng.getActiveSceneId(),
        stats: eng.getRenderStats(),
        tracked: eng.getTrackedCounts(),
      };
    });

    expect(diagnostics).not.toBeNull();
    expect(diagnostics!.status).toBe("ready");
    expect(diagnostics!.activeSceneId).toBe("demo-distributed-web-platform");
    expect(diagnostics!.stats.calls).toBeGreaterThan(0);
    expect(diagnostics!.stats.triangles).toBeGreaterThan(500);
    expect(diagnostics!.stats.geometries).toBeGreaterThan(0);
    expect(diagnostics!.stats.textures).toBeGreaterThan(0);
    expect(diagnostics!.stats.programs).toBeGreaterThan(0);
    expect(diagnostics!.tracked.engine).toBeGreaterThan(0);
    expect(diagnostics!.tracked.scene).toBeGreaterThan(0);

    console.log(
      "[ArchVerse Phase 4 Visual QA] Initial Render Stats:",
      diagnostics!.stats
    );

    // Screenshot 1: Full architecture scene
    await waitForAnimationFrames(page, 6);
    await page.screenshot({
      path: path.join(screenshotDir, "phase4-full-architecture.png"),
    });

    // 2. Measure requestAnimationFrame deltas during active playback + explode + X-Ray
    const playButton = page.getByRole("button", { name: "Play Timeline" });
    await playButton.click();

    const assemblyExplodeSlider = page.getByRole("slider", {
      name: "Assembly Explode Progress",
    });
    await assemblyExplodeSlider.fill("50");
    await expect(viewportMount).toContainText("EXPLODED");

    const xrayToggle = page.getByTestId("inspection-xray-toggle");
    await xrayToggle.click();
    await expect(viewportMount).toContainText("X-RAY");

    const rafStats = await page.evaluate(
      () =>
        new Promise<{
          frameCount: number;
          avgMs: number;
          minMs: number;
          p95Ms: number;
          maxMs: number;
        }>((resolve) => {
          const timestamps: number[] = [];
          const start = performance.now();
          const tick = (now: number) => {
            timestamps.push(now);
            // >= 750ms and >= 6 frames (slow software-GL CI runners), capped at 5s.
            const elapsed = now - start;
            if (elapsed < 5000 && (elapsed < 750 || timestamps.length < 7)) {
              requestAnimationFrame(tick);
              return;
            }
            const deltas: number[] = [];
            for (let i = 1; i < timestamps.length; i++) {
              deltas.push(
                Number((timestamps[i]! - timestamps[i - 1]!).toFixed(2))
              );
            }
            const sorted = [...deltas].sort((a, b) => a - b);
            const sum = deltas.reduce((acc, v) => acc + v, 0);
            const avgMs =
              deltas.length > 0 ? Number((sum / deltas.length).toFixed(2)) : 0;
            const p95Index = Math.min(
              sorted.length - 1,
              Math.floor(sorted.length * 0.95)
            );
            resolve({
              frameCount: deltas.length,
              avgMs,
              minMs: sorted[0] ?? 0,
              p95Ms: sorted[p95Index] ?? 0,
              maxMs: sorted[sorted.length - 1] ?? 0,
            });
          };
          requestAnimationFrame(tick);
        })
    );

    console.log(
      "[ArchVerse Phase 4 Visual QA] rAF Deltas (Playback + Explode + X-Ray):",
      rafStats
    );
    expect(rafStats.frameCount).toBeGreaterThanOrEqual(5);
    expect(rafStats.avgMs).toBeGreaterThan(0);
    expect(rafStats.avgMs).toBeLessThan(250);

    // Pause playback and restore neutral explode/X-Ray before targeted screenshots
    await page.getByRole("button", { name: "Pause Timeline" }).click();
    await assemblyExplodeSlider.fill("0");
    await xrayToggle.click();
    await expect(viewportMount).not.toContainText("EXPLODED");
    await expect(viewportMount).not.toContainText("X-RAY");

    const targetSelect = page.getByLabel("Select Component or Connection");
    const primDetails = page.getByTestId("inspected-primitive-details");

    // Screenshot 2: Selected API Gateway
    await targetSelect.selectOption("primitive:api-gateway");
    await expect(primDetails).toBeVisible();
    await expect(primDetails).toContainText("API Gateway");
    await waitForAnimationFrames(page, 4);
    await page.screenshot({
      path: path.join(screenshotDir, "phase4-selected-api-gateway.png"),
    });

    // Screenshot 3: Exploded DatabaseNode (100%)
    await targetSelect.selectOption("primitive:database-node");
    await expect(primDetails).toContainText("Primary Database Node");
    const compExplodeSlider = page.getByRole("slider", {
      name: "Component Explode Progress",
    });
    await compExplodeSlider.fill("100");
    await expect(primDetails).toContainText("100%");
    await waitForAnimationFrames(page, 4);
    await page.screenshot({
      path: path.join(screenshotDir, "phase4-exploded-database.png"),
    });

    // Collapse database-node back to 0% before CacheCluster X-Ray shot
    await compExplodeSlider.fill("0");
    await expect(primDetails).toContainText("0%");

    // Screenshot 4: Isolated X-Ray CacheCluster
    await targetSelect.selectOption("primitive:cache-cluster");
    await expect(primDetails).toContainText("Distributed Cache Cluster");
    const isolateXrayToggle = page.getByTestId("isolate-xray-toggle");
    await isolateXrayToggle.click();
    await expect(viewportMount).toContainText("X-RAY SCOPED");
    await waitForAnimationFrames(page, 4);
    await page.screenshot({
      path: path.join(screenshotDir, "phase4-xray-cache-cluster.png"),
    });

    // Turn off isolated X-Ray before degraded ServiceNode shot
    await isolateXrayToggle.click();
    await expect(viewportMount).not.toContainText("X-RAY SCOPED");

    // Screenshot 5: Degraded/Offline ServiceNode at t = 10s under node-crash
    const scrubber = page.getByRole("slider", { name: "Timeline Scrubber" });
    await scrubber.fill("10000");
    await telemetryRail.locator('[data-scenario="node-crash"]').click();
    await expect(
      telemetryRail.locator('[data-node-id="service-api-1"]')
    ).toContainText(/offline/i);

    await targetSelect.selectOption("primitive:service-api-1");
    await expect(primDetails).toContainText("API Service Node 1");
    await expect(primDetails).toContainText(/offline/i);
    await primDetails.scrollIntoViewIfNeeded();
    await waitForAnimationFrames(page, 4);
    await page.screenshot({
      path: path.join(screenshotDir, "phase4-degraded-service-node.png"),
    });

    // Confirm all 5 screenshots exist on disk and are non-empty PNGs
    const expectedFiles = [
      "phase4-full-architecture.png",
      "phase4-selected-api-gateway.png",
      "phase4-exploded-database.png",
      "phase4-xray-cache-cluster.png",
      "phase4-degraded-service-node.png",
    ];
    for (const filename of expectedFiles) {
      const fullPath = path.join(screenshotDir, filename);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(10_000);
    }

    expect(errors).toEqual([]);
  });
});
