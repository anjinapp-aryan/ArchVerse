import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";

const ENV_SCREENSHOT_DIR = process.env.ARCHVERSE_SCREENSHOT_DIR;

function resolveScreenshotDir(): string {
  if (ENV_SCREENSHOT_DIR && ENV_SCREENSHOT_DIR.trim().length > 0) {
    return ENV_SCREENSHOT_DIR;
  }
  return path.join(os.tmpdir(), "archverse-phase5-screenshots");
}

interface PngSampleMetrics {
  readonly width: number;
  readonly height: number;
  readonly sampledPixels: number;
  readonly uniqueQuantizedColors: number;
  readonly nonBackgroundPixels: number;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit RGB/RGBA PNG buffer (using Node built-in zlib) and samples
 * the central 60% viewport region to verify real non-blank WebGL pixel output.
 */
function analyzePngCenterPixels(pngBuffer: Buffer): PngSampleMetrics {
  const signature = pngBuffer.subarray(0, 8);
  expect(signature.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
    true
  );

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (type === "IHDR") {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      bitDepth = pngBuffer[dataStart + 8] ?? 0;
      colorType = pngBuffer[dataStart + 9] ?? 0;
    } else if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(bitDepth).toBe(8);
  expect([2, 6]).toContain(colorType);

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const reconstructed = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filterOffset = y * (stride + 1);
    const filterType = inflated[filterOffset] ?? 0;
    const rowStart = y * stride;
    const prevRowStart = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const raw = inflated[filterOffset + 1 + x] ?? 0;
      const a = x >= bpp ? (reconstructed[rowStart + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (reconstructed[prevRowStart + x] ?? 0) : 0;
      const c =
        x >= bpp && y > 0 ? (reconstructed[prevRowStart + x - bpp] ?? 0) : 0;

      let value = raw;
      if (filterType === 1) {
        value = (raw + a) & 0xff;
      } else if (filterType === 2) {
        value = (raw + b) & 0xff;
      } else if (filterType === 3) {
        value = (raw + ((a + b) >> 1)) & 0xff;
      } else if (filterType === 4) {
        value = (raw + paethPredictor(a, b, c)) & 0xff;
      }
      reconstructed[rowStart + x] = value;
    }
  }

  const xMin = Math.floor(width * 0.2);
  const xMax = Math.floor(width * 0.8);
  const yMin = Math.floor(height * 0.2);
  const yMax = Math.floor(height * 0.8);

  const bgR = reconstructed[0] ?? 255;
  const bgG = reconstructed[1] ?? 255;
  const bgB = reconstructed[2] ?? 255;

  const uniqueColors = new Set<number>();
  let sampledPixels = 0;
  let nonBackgroundPixels = 0;

  for (let y = yMin; y < yMax; y += 3) {
    for (let x = xMin; x < xMax; x += 3) {
      const idx = y * stride + x * bpp;
      const r = reconstructed[idx] ?? 0;
      const g = reconstructed[idx + 1] ?? 0;
      const b = reconstructed[idx + 2] ?? 0;

      sampledPixels += 1;
      const quantized = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      uniqueColors.add(quantized);

      const bgDist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      if (bgDist > 18) {
        nonBackgroundPixels += 1;
      }
    }
  }

  return {
    width,
    height,
    sampledPixels,
    uniqueQuantizedColors: uniqueColors.size,
    nonBackgroundPixels,
  };
}

async function waitForAnimationFrames(page: Page, count = 6): Promise<void> {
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

async function waitForCameraAndFramesToSettle(page: Page): Promise<void> {
  // CameraManager flights take 550ms; wait for flight completion and fresh WebGL frames.
  await page.waitForTimeout(700);
  await waitForAnimationFrames(page, 6);
}

async function expectCanvasNonBlank(canvas: Locator): Promise<void> {
  const pngBuffer = await canvas.screenshot();
  const metrics = analyzePngCenterPixels(pngBuffer);
  expect(metrics.sampledPixels).toBeGreaterThan(100);
  expect(metrics.uniqueQuantizedColors).toBeGreaterThan(8);
  expect(metrics.nonBackgroundPixels).toBeGreaterThan(250);
}

test.describe("ArchVerse Phase 5 Visual QA, Responsive Accessibility & 8 Inspection Screenshots", () => {
  test("verifies /lesson WebGL telemetry, rAF smoothness, non-blank canvas, and captures all 8 Phase 5 visual inspection screenshots", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const screenshotDir = resolveScreenshotDir();
    fs.mkdirSync(screenshotDir, { recursive: true });

    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 1440, height: 1080 });
    await page.goto("/lesson");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    const canvas = viewportMount.locator("canvas");
    const inspectionPanel = page.getByTestId("inspection-panel");
    const telemetryRail = page.getByTestId("telemetry-rail");
    const scrubber = page.getByRole("slider", { name: "Timeline Scrubber" });
    const targetSelect = page.getByLabel("Select Component or Connection");
    const primDetails = page.getByTestId("inspected-primitive-details");

    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );
    await expect(canvas).toHaveCount(1);
    await expect(page.getByTestId("lesson-player")).toBeVisible();
    await expect(inspectionPanel).toContainText("14P · 19L");

    // 1. Verify WebGL renderer.info telemetry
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
    expect(diagnostics!.activeSceneId).toBe("lesson-request-journey");
    expect(diagnostics!.stats.calls).toBeGreaterThan(0);
    expect(diagnostics!.stats.triangles).toBeGreaterThan(500);
    expect(diagnostics!.stats.geometries).toBeGreaterThan(0);
    expect(diagnostics!.stats.textures).toBeGreaterThan(0);
    expect(diagnostics!.stats.programs).toBeGreaterThan(0);
    expect(diagnostics!.tracked.engine).toBeGreaterThan(0);
    expect(diagnostics!.tracked.scene).toBeGreaterThan(0);

    console.log(
      "[ArchVerse Phase 5 Visual QA] Initial Render Stats:",
      diagnostics!.stats
    );

    // Screenshot 1: Chapter 1 Full Architecture Overview (t = 0.00s)
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 01 / 11"
    );
    await expect(page.getByTestId("timeline-timestamp")).toContainText("0.00s");
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-01-overview.png"),
    });

    // Measure rAF frame delta smoothness during lesson playback + chapter switching
    await page.getByRole("button", { name: "Play Timeline" }).click();
    const rafPromise = page.evaluate(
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

    await page.waitForTimeout(250);
    await page
      .getByTestId("lesson-timeline-chapters")
      .getByRole("button", { name: /C03:/i })
      .click();
    await page.getByRole("button", { name: "Play Timeline" }).click();
    await page.waitForTimeout(250);
    await page
      .getByTestId("lesson-timeline-chapters")
      .getByRole("button", { name: /C05:/i })
      .click();

    const rafStats = await rafPromise;
    console.log(
      "[ArchVerse Phase 5 Visual QA] rAF Deltas (Playback + Chapter Switch):",
      rafStats
    );
    expect(rafStats.frameCount).toBeGreaterThanOrEqual(5);
    expect(rafStats.avgMs).toBeGreaterThan(0);
    expect(rafStats.avgMs).toBeLessThan(250);

    // Restart cleanly before deterministic screenshot sequence
    const pauseBtn = page.getByRole("button", { name: "Pause Timeline" });
    if (await pauseBtn.isVisible()) {
      await pauseBtn.click();
    }
    await page.getByRole("button", { name: "Restart Lesson" }).click();
    await expect(page.getByTestId("timeline-timestamp")).toContainText("0.00s");

    // Screenshot 2: Request in Progress (t = 1.60s, full overview showing blue packets across tiers)
    await scrubber.fill("1600");
    await expect(page.getByTestId("timeline-timestamp")).toContainText("1.60s");
    await page.getByRole("button", { name: "Fit Architecture" }).click();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-02-request-in-progress.png"),
    });

    // Screenshot 3: Chapter 3 CDN Cache Hit view (t = 4.00s, focused on CDN Edge)
    await scrubber.fill("4000");
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 03 / 11"
    );
    await page.getByRole("button", { name: "Focus Component" }).click();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-03-cdn-hit.png"),
    });

    // Screenshot 4: Chapter 9 Database Processing (t = 18.00s, database-node selected + deep dive + exploded)
    await scrubber.fill("18000");
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 09 / 11"
    );
    await targetSelect.selectOption("primitive:database-node");
    await expect(primDetails).toBeVisible();
    await expect(primDetails).toContainText("Primary Database");

    const compExplodeSlider = page.getByRole("slider", {
      name: "Component Explode Progress",
    });
    await compExplodeSlider.fill("100");
    await expect(primDetails).toContainText("100%");

    await page.getByTestId("lesson-deep-dive-toggle").click();
    await expect(page.getByTestId("lesson-deep-dive-content")).toBeVisible();

    await page.getByRole("button", { name: "Focus Component Camera" }).click();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-04-database-processing.png"),
    });

    // Restore neutral explode, deep-dive, and selection before next screenshot
    await compExplodeSlider.fill("0");
    await page.getByTestId("lesson-deep-dive-toggle").click();
    await targetSelect.selectOption("");

    // Screenshot 5: Chapter 8 Message Broker & Queue Flow (t = 15.20s, async violet flow focused on message-broker)
    await scrubber.fill("15200");
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 08 / 11"
    );
    await page.getByRole("button", { name: "Focus Component" }).click();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-05-message-broker-flow.png"),
    });

    // Screenshot 6: Slow Database Experiment (slow-database at t = 12.00s showing DEGRADED badge & vs Normal Operation)
    await page.getByRole("button", { name: "Fit Architecture" }).click();
    await scrubber.fill("12000");
    const slowDbScenarioBtn = telemetryRail.locator(
      '[data-scenario="slow-database"]'
    );
    await slowDbScenarioBtn.click();

    const dbNodeRow = telemetryRail.locator('[data-node-id="database-node"]');
    await expect(dbNodeRow).toContainText(/degraded/i);
    const comparisonPanel = page.getByTestId("experiment-comparison-panel");
    await expect(comparisonPanel).toBeVisible();
    await expect(comparisonPanel).toContainText("vs Normal Operation Comparison");

    // Scroll comparison panel into view so both DEGRADED badge and full comparison panel are visible
    await dbNodeRow.scrollIntoViewIfNeeded();
    await comparisonPanel.scrollIntoViewIfNeeded();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-06-slow-database.png"),
    });

    // Screenshot 7: Node Failure Experiment (node-crash at t = 10.00s showing User Service OFFLINE & comparison panel)
    await scrubber.fill("10000");
    await telemetryRail.locator('[data-scenario="node-crash"]').click();

    const userServiceRow = telemetryRail.locator('[data-node-id="user-service"]');
    await expect(userServiceRow).toContainText(/offline/i);
    await expect(comparisonPanel).toBeVisible();
    await userServiceRow.scrollIntoViewIfNeeded();
    await comparisonPanel.scrollIntoViewIfNeeded();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-07-node-failure.png"),
    });

    // Screenshot 8: Chapter 11 Lesson Recap (t = 22.50s overview with chapter syllabus / completion progress)
    await telemetryRail.locator('[data-scenario="nominal"]').click();
    await expect(comparisonPanel).toHaveCount(0);
    await scrubber.fill("22500");
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 11 / 11"
    );
    await page.getByRole("button", { name: "Fit Architecture" }).click();
    await page.getByTestId("lesson-syllabus-list").scrollIntoViewIfNeeded();
    await waitForCameraAndFramesToSettle(page);
    await expectCanvasNonBlank(canvas);
    await page.screenshot({
      path: path.join(screenshotDir, "phase5-08-lesson-recap.png"),
    });

    // Confirm all 8 PNG screenshots exist on disk and are substantial non-empty PNGs
    const expectedScreenshots = [
      "phase5-01-overview.png",
      "phase5-02-request-in-progress.png",
      "phase5-03-cdn-hit.png",
      "phase5-04-database-processing.png",
      "phase5-05-message-broker-flow.png",
      "phase5-06-slow-database.png",
      "phase5-07-node-failure.png",
      "phase5-08-lesson-recap.png",
    ];
    for (const filename of expectedScreenshots) {
      const fullPath = path.join(screenshotDir, filename);
      expect(fs.existsSync(fullPath), `Missing screenshot ${fullPath}`).toBe(
        true
      );
      expect(fs.statSync(fullPath).size).toBeGreaterThan(10_000);
    }

    expect(errors).toEqual([]);
  });

  test("verifies /lesson responsive tablet (768x1024) and mobile (390x844) layouts with zero overflow and keyboard Tab/Arrow navigation", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    // 1. Tablet breakpoint (768x1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/lesson");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    const canvas = viewportMount.locator("canvas");

    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );
    await expect(canvas).toHaveCount(1);
    await expect(page.getByTestId("lesson-player")).toBeVisible();

    const tabletOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(tabletOverflow).toBe(false);

    // Keyboard ArrowRight / ArrowLeft navigation across Mobile/Tablet Inspector Tabs
    const tablist = page.getByRole("tablist", {
      name: "Mobile Inspector Panels",
    });
    const explanationTab = tablist.getByRole("tab", { name: "Explanation" });
    const inspectionTab = tablist.getByRole("tab", { name: "Inspection" });
    const telemetryTab = tablist.getByRole("tab", {
      name: "Telemetry & Scenarios",
    });

    await expect(explanationTab).toHaveAttribute("aria-selected", "true");
    await explanationTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(inspectionTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("inspection-panel")).toBeVisible();

    await page.keyboard.press("ArrowRight");
    await expect(telemetryTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("telemetry-rail")).toBeVisible();

    await page.keyboard.press("ArrowLeft");
    await expect(inspectionTab).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("ArrowLeft");
    await expect(explanationTab).toHaveAttribute("aria-selected", "true");

    // Keyboard Tab moves focus cleanly across interactive controls
    await page.keyboard.press("Tab");
    const focusedTag = await page.evaluate(
      () => document.activeElement?.tagName ?? ""
    );
    expect(["BUTTON", "INPUT", "SELECT", "A"]).toContain(focusedTag);

    // 2. Mobile breakpoint (390x844) across all 3 tabs with zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await expect(canvas).toHaveCount(1);

    for (const tab of [explanationTab, inspectionTab, telemetryTab]) {
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow).toBe(false);
    }

    await expectCanvasNonBlank(canvas);
    expect(errors).toEqual([]);
  });
});
