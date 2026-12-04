import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";

const ENV_SCREENSHOT_DIR = process.env.ARCHVERSE_SCREENSHOT_DIR;

interface AnnotationSnapshot {
  readonly id: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly labelX: number;
  readonly labelY: number;
}

interface PngSampleMetrics {
  readonly width: number;
  readonly height: number;
  readonly sampledPixels: number;
  readonly uniqueQuantizedColors: number;
  readonly nonBackgroundPixels: number;
  readonly darkInkPixels: number;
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
 * the central 60% viewport region to prove real non-blank WebGL pixel output.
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

  // Sample top-left pixel as reference background color
  const bgR = reconstructed[0] ?? 255;
  const bgG = reconstructed[1] ?? 255;
  const bgB = reconstructed[2] ?? 255;

  const uniqueColors = new Set<number>();
  let sampledPixels = 0;
  let nonBackgroundPixels = 0;
  let darkInkPixels = 0;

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

      if (r < 95 && g < 95 && b < 110) {
        darkInkPixels += 1;
      }
    }
  }

  return {
    width,
    height,
    sampledPixels,
    uniqueQuantizedColors: uniqueColors.size,
    nonBackgroundPixels,
    darkInkPixels,
  };
}

async function readAnnotationSnapshots(
  page: Page
): Promise<AnnotationSnapshot[]> {
  return page
    .locator('[data-testid="viewport-annotations"] g[data-annotation-id]')
    .evaluateAll((groups) =>
      groups.map((group) => {
        const circles = group.querySelectorAll("circle");
        const anchorCircle = circles[0];
        const labelCircle = circles[1];
        return {
          id: group.getAttribute("data-annotation-id") ?? "",
          anchorX: Number(anchorCircle?.getAttribute("cx") ?? 0),
          anchorY: Number(anchorCircle?.getAttribute("cy") ?? 0),
          labelX: Number(labelCircle?.getAttribute("cx") ?? 0),
          labelY: Number(labelCircle?.getAttribute("cy") ?? 0),
        };
      })
    );
}

function maxAnnotationShift(
  before: readonly AnnotationSnapshot[],
  after: readonly AnnotationSnapshot[]
): number {
  let maxDelta = 0;
  for (const prev of before) {
    const next = after.find((item) => item.id === prev.id);
    if (!next) continue;
    maxDelta = Math.max(
      maxDelta,
      Math.abs(next.anchorX - prev.anchorX),
      Math.abs(next.anchorY - prev.anchorY),
      Math.abs(next.labelX - prev.labelX),
      Math.abs(next.labelY - prev.labelY)
    );
  }
  return maxDelta;
}

async function waitForPresetFlightToSettle(page: Page): Promise<void> {
  // CameraManager uses a 550ms cubic flight; wait until consecutive samples match.
  await page.waitForTimeout(650);
  let previous = await readAnnotationSnapshots(page);
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.waitForTimeout(120);
    const current = await readAnnotationSnapshots(page);
    if (
      current.length > 0 &&
      maxAnnotationShift(previous, current) < 0.75
    ) {
      return;
    }
    previous = current;
  }
}

async function expectCanvasDimensionsSynced(
  viewportMount: Locator
): Promise<{ clientWidth: number; clientHeight: number; dpr: number }> {
  const dims = await viewportMount.evaluate((el) => {
    const canvas = el.querySelector("canvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    return {
      clientWidth: Math.round(el.clientWidth),
      clientHeight: Math.round(el.clientHeight),
      dpr,
      canvasWidth: canvas?.width ?? 0,
      canvasHeight: canvas?.height ?? 0,
    };
  });

  expect(dims.clientWidth).toBeGreaterThan(0);
  expect(dims.clientHeight).toBeGreaterThan(0);
  expect(dims.canvasWidth).toBe(Math.round(dims.clientWidth * dims.dpr));
  expect(dims.canvasHeight).toBe(Math.round(dims.clientHeight * dims.dpr));
  return {
    clientWidth: dims.clientWidth,
    clientHeight: dims.clientHeight,
    dpr: dims.dpr,
  };
}

test.describe("ArchVerse Real Chromium WebGL Visual, Camera & Performance QA", () => {
  test("verifies WebGL readiness, non-blank rendering, presets, orbit/zoom, resize, rAF timing, and verification screenshots", async ({
    page,
  }, testInfo) => {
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
    await page.goto("/");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    const canvas = viewportMount.locator("canvas");
    const annotationsSvg = page.getByTestId("viewport-annotations");

    // 1. Real WebGL canvas initialization
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(canvas).toHaveCount(1);

    const canvasBox = await canvas.boundingBox();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox!.width).toBeGreaterThan(400);
    expect(canvasBox!.height).toBeGreaterThan(300);

    await expectCanvasDimensionsSynced(viewportMount);

    // Wait for first settled render stats to populate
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

    // 2. Verify window.__archverseEngine diagnostics
    const diagnostics = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            getStatus: () => string;
            getActiveSceneId: () => string | null;
            getDrawCalls: () => number;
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
        drawCalls: eng.getDrawCalls(),
        stats: eng.getRenderStats(),
        tracked: eng.getTrackedCounts(),
      };
    });

    expect(diagnostics).not.toBeNull();
    expect(diagnostics!.status).toBe("ready");
    expect(diagnostics!.activeSceneId).toBe("demo-server-rack");
    expect(diagnostics!.drawCalls).toBeGreaterThan(0);
    expect(diagnostics!.drawCalls).toBeLessThan(80);

    const { stats, tracked } = diagnostics!;
    expect(Number.isFinite(stats.triangles)).toBe(true);
    expect(Number.isFinite(stats.geometries)).toBe(true);
    expect(Number.isFinite(stats.textures)).toBe(true);
    expect(Number.isFinite(stats.programs)).toBe(true);
    expect(stats.triangles).toBeGreaterThan(100);
    expect(stats.geometries).toBeGreaterThan(0);
    expect(stats.textures).toBeGreaterThan(0);
    expect(stats.programs).toBeGreaterThan(0);
    expect(tracked.engine).toBeGreaterThan(0);
    expect(tracked.scene).toBeGreaterThan(0);

    await expect(page.getByTestId("viewport-stats")).toContainText(
      `${stats.calls} DC · DESKTOP`
    );
    // Learner view hides the engineering readout; counts stay as data-* attrs.
    await expect(page.getByTestId("viewport-stats")).toBeHidden();
    await expect(page.getByTestId("viewport-stats")).toHaveAttribute(
      "data-draw-calls",
      String(stats.calls)
    );

    // 3. Save Desktop ISO verification screenshot (with callouts visible)
    await expect(annotationsSvg).toBeVisible();
    await waitForPresetFlightToSettle(page);
    await page.screenshot({
      path: path.join(screenshotDir, "desktop-iso.png"),
    });

    // 4. Verify non-blank WebGL rendering with Callouts temporarily hidden
    // so only the real WebGL canvas surface is sampled in the center region.
    const calloutsButton = page.getByTitle("Toggle Drafting Balloons");
    await calloutsButton.click();
    await expect(annotationsSvg).toHaveCount(0);

    const rawCanvasPng = await canvas.screenshot();
    const pixelMetrics = analyzePngCenterPixels(rawCanvasPng);
    console.log("[ArchVerse QA] WebGL Center Canvas Pixel Metrics:", pixelMetrics);
    expect(pixelMetrics.uniqueQuantizedColors).toBeGreaterThan(10);
    expect(pixelMetrics.nonBackgroundPixels).toBeGreaterThan(500);
    expect(pixelMetrics.darkInkPixels).toBeGreaterThan(25);

    // Toggle Callouts back ON and verify SVG overlays return
    await calloutsButton.click();
    await expect(annotationsSvg).toBeVisible();

    // Verify Grid toggle updates viewport mount background class cleanly
    const gridButton = page.getByTitle("Toggle Drafting Grid");
    await expect(viewportMount).toHaveClass(/drafting-sheet-grid/);
    await gridButton.click();
    await expect(viewportMount).not.toHaveClass(/drafting-sheet-grid/);
    await expect(viewportMount).toHaveClass(/bg-white/);
    await gridButton.click();
    await expect(viewportMount).toHaveClass(/drafting-sheet-grid/);

    // 5. Verify camera presets from ViewportToolbar & DraftingHeader + rAF frame timings
    const isoAnnotations = await readAnnotationSnapshots(page);
    expect(isoAnnotations).toHaveLength(4);
    // On-node pill badges: one per anchor, each attached close to its node
    // (no margin-pinned leader lines).
    await expect(
      page.locator('[data-testid="viewport-node-badges"] [data-badge-id]')
    ).toHaveCount(4);
    for (const ann of isoAnnotations) {
      expect(
        Math.hypot(ann.labelX - ann.anchorX, ann.labelY - ann.anchorY)
      ).toBeLessThan(160);
    }

    // Measure actual rAF frame deltas in Chromium during ISO -> TOP camera flight
    const rafTimingPromise = page.evaluate(
      () =>
        new Promise<{
          deltasMs: number[];
          avgMs: number;
          minMs: number;
          maxMs: number;
          p95Ms: number;
        }>((resolve) => {
          const timestamps: number[] = [];
          const start = performance.now();
          const tick = (now: number) => {
            timestamps.push(now);
            if (now - start < 750) {
              requestAnimationFrame(tick);
              return;
            }
            const deltasMs: number[] = [];
            for (let i = 1; i < timestamps.length; i++) {
              deltasMs.push(
                Number((timestamps[i]! - timestamps[i - 1]!).toFixed(2))
              );
            }
            const sorted = [...deltasMs].sort((a, b) => a - b);
            const sum = deltasMs.reduce((acc, v) => acc + v, 0);
            const avgMs =
              deltasMs.length > 0
                ? Number((sum / deltasMs.length).toFixed(2))
                : 0;
            const p95Index = Math.min(
              sorted.length - 1,
              Math.floor(sorted.length * 0.95)
            );
            resolve({
              deltasMs,
              avgMs,
              minMs: sorted[0] ?? 0,
              maxMs: sorted[sorted.length - 1] ?? 0,
              p95Ms: sorted[p95Index] ?? 0,
            });
          };
          requestAnimationFrame(tick);
        })
    );

    // Trigger TOP preset via ViewportToolbar
    const toolbarPresets = page
      .getByTestId("viewport-toolbar")
      .getByRole("group", {
        name: "Viewport Camera Presets",
        exact: true,
      });

    await toolbarPresets
      .getByRole("button", { name: "Viewport Camera: TOP" })
      .click();

    const rafTimings = await rafTimingPromise;
    console.log(
      "[ArchVerse QA] Chromium rAF Frame Deltas during TOP Preset Flight:",
      {
        frameCount: rafTimings.deltasMs.length,
        avgMs: rafTimings.avgMs,
        minMs: rafTimings.minMs,
        p95Ms: rafTimings.p95Ms,
        maxMs: rafTimings.maxMs,
      }
    );
    expect(rafTimings.deltasMs.length).toBeGreaterThanOrEqual(5);
    expect(rafTimings.avgMs).toBeGreaterThan(0);
    expect(rafTimings.avgMs).toBeLessThan(250);

    await waitForPresetFlightToSettle(page);
    await expect(viewportMount).toContainText("VIEW: top-blueprint");
    await expect(
      toolbarPresets.getByRole("button", { name: "Viewport Camera: TOP" })
    ).toHaveAttribute("aria-pressed", "true");

    const topAnnotations = await readAnnotationSnapshots(page);
    expect(topAnnotations).toHaveLength(4);
    expect(maxAnnotationShift(isoAnnotations, topAnnotations)).toBeGreaterThan(
      30
    );

    // Save Desktop TOP verification screenshot
    await page.screenshot({
      path: path.join(screenshotDir, "desktop-top.png"),
    });

    // Trigger FRONT preset via ViewportToolbar
    await toolbarPresets
      .getByRole("button", { name: "Viewport Camera: FRONT" })
      .click();
    await waitForPresetFlightToSettle(page);
    await expect(viewportMount).toContainText("VIEW: front-elevation");
    await expect(
      toolbarPresets.getByRole("button", { name: "Viewport Camera: FRONT" })
    ).toHaveAttribute("aria-pressed", "true");

    const frontAnnotations = await readAnnotationSnapshots(page);
    expect(maxAnnotationShift(topAnnotations, frontAnnotations)).toBeGreaterThan(
      30
    );

    // Trigger SIDE preset via ViewportToolbar
    await toolbarPresets
      .getByRole("button", { name: "Viewport Camera: SIDE" })
      .click();
    await waitForPresetFlightToSettle(page);
    await expect(viewportMount).toContainText("VIEW: side-elevation");

    const sideAnnotations = await readAnnotationSnapshots(page);
    expect(
      maxAnnotationShift(frontAnnotations, sideAnnotations)
    ).toBeGreaterThan(30);

    // 6. Verify pointer drag orbit and wheel zoom shift the 3D view, and RESET restores it
    const boxBeforeOrbit = await canvas.boundingBox();
    expect(boxBeforeOrbit).not.toBeNull();
    const cx = boxBeforeOrbit!.x + boxBeforeOrbit!.width * 0.5;
    const cy = boxBeforeOrbit!.y + boxBeforeOrbit!.height * 0.5;

    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 140, cy - 60, { steps: 10 });
    await page.mouse.up();
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(300);

    const orbitedAnnotations = await readAnnotationSnapshots(page);
    expect(
      maxAnnotationShift(sideAnnotations, orbitedAnnotations)
    ).toBeGreaterThan(15);

    // Reset via ViewportToolbar Reset button restores SIDE preset vantage
    await page.getByRole("button", { name: "Reset Viewport Camera" }).click();
    await waitForPresetFlightToSettle(page);
    const resetViaToolbarAnnotations = await readAnnotationSnapshots(page);
    expect(
      maxAnnotationShift(sideAnnotations, resetViaToolbarAnnotations)
    ).toBeLessThan(8);

    // Return to ISO via ViewportToolbar + test ViewportToolbar Reset button after drag
    await toolbarPresets
      .getByRole("button", { name: "Viewport Camera: ISO" })
      .click();
    await waitForPresetFlightToSettle(page);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 120, cy + 50, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);

    await page.getByRole("button", { name: "Reset Viewport Camera" }).click();
    await waitForPresetFlightToSettle(page);
    const resetViaToolbarIsoAnnotations = await readAnnotationSnapshots(page);
    expect(
      maxAnnotationShift(isoAnnotations, resetViaToolbarIsoAnnotations)
    ).toBeLessThan(8);

    // 7. Verify resize updates canvas dimensions & quality tier cleanly
    await page.setViewportSize({ width: 960, height: 720 });
    await page.waitForTimeout(200);
    const resizedDesktopDims = await expectCanvasDimensionsSynced(viewportMount);
    await expect(page.getByTestId("viewport-dimensions")).toContainText(
      `${resizedDesktopDims.clientWidth} × ${resizedDesktopDims.clientHeight}px`
    );

    // Resize to mobile (390x844), confirm MOBILE quality tier + capture mobile ISO screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const resizedMobileDims = await expectCanvasDimensionsSynced(viewportMount);
    await expect(page.getByTestId("viewport-dimensions")).toContainText(
      `${resizedMobileDims.clientWidth} × ${resizedMobileDims.clientHeight}px`
    );
    await expect(page.getByTestId("viewport-stats")).toContainText("MOBILE");

    await waitForPresetFlightToSettle(page);
    await page.screenshot({
      path: path.join(screenshotDir, "mobile-iso.png"),
    });

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);
    expect(errors).toEqual([]);
  });
});
