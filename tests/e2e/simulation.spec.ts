import { expect, test, type Locator, type Page } from "@playwright/test";

async function scrubTimelineTo(page: Page, targetMs: number): Promise<void> {
  const scrubber = page.getByRole("slider", { name: "Timeline Scrubber" });
  await scrubber.fill(String(targetMs));
  const expectedLabel = `${(targetMs / 1000).toFixed(2)}s / 24.00s`;
  await expect(page.getByTestId("timeline-timestamp")).toContainText(
    expectedLabel
  );
}

async function readTelemetrySnapshot(telemetryRail: Locator): Promise<{
  readonly throughputRps: number;
  readonly activePackets: number;
  readonly latencyMs: number;
  readonly totalRequests: number;
  readonly failedRequests: number;
}> {
  const text = (await telemetryRail.innerText()) ?? "";
  const latencyMatch = text.match(/([\d.]+)\s*ms/i);
  const throughputMatch = text.match(/([\d.]+)\s*req\/s/i);
  const activeMatch = text.match(/active:\s*(\d+)\s*pkt/i);
  const countsMatch = text.match(/(\d+)\s*failed\s*\/\s*(\d+)\s*total/i);

  return {
    latencyMs: Number(latencyMatch?.[1] ?? 0),
    throughputRps: Number(throughputMatch?.[1] ?? 0),
    activePackets: Number(activeMatch?.[1] ?? 0),
    failedRequests: Number(countsMatch?.[1] ?? 0),
    totalRequests: Number(countsMatch?.[2] ?? 0),
  };
}

function parseTimestampSeconds(text: string): number {
  const match = text.match(/([\d.]+)s\s*\//i);
  return Number(match?.[1] ?? 0);
}

test.describe("ArchVerse Phase 3 Simulation, Telemetry & WebGL Resilience E2E", () => {
  test("verifies timeline transport, all 5 scenarios, draw-call budget, persistent canvas, and WebGL context loss/restore", async ({
    page,
  }) => {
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
    const telemetryRail = page.getByTestId("telemetry-rail");
    const timestampEl = page.getByTestId("timeline-timestamp");

    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(viewportMount.locator("canvas")).toHaveCount(1);
    await expect(telemetryRail).toBeVisible();
    await expect(timestampEl).toContainText("0.00s / 24.00s");

    // Capture exact <canvas> DOM identity
    await viewportMount.evaluate((el) => {
      const win = window as unknown as {
        __archverseSimCanvasRef?: Element | null;
      };
      win.__archverseSimCanvasRef = el.querySelector("canvas");
    });

    // 1. TimelineTransport: Play advances, Pause stops, Reset -> 0, Step Forward/Backward, Scrubber
    await page.getByRole("button", { name: "Play Timeline" }).click();
    await expect(
      page.getByRole("button", { name: "Pause Timeline" })
    ).toBeVisible();

    await expect
      .poll(async () =>
        parseTimestampSeconds((await timestampEl.textContent()) ?? "")
      )
      .toBeGreaterThan(0.15);

    await page.getByRole("button", { name: "Pause Timeline" }).click();
    await expect(
      page.getByRole("button", { name: "Play Timeline" })
    ).toBeVisible();

    const pausedText = (await timestampEl.textContent()) ?? "";
    await page.waitForTimeout(300);
    await expect(timestampEl).toHaveText(pausedText);

    await page.getByRole("button", { name: "Reset Timeline" }).click();
    await expect(timestampEl).toContainText("0.00s / 24.00s");

    await page.getByRole("button", { name: "Step Forward" }).click();
    await expect(timestampEl).toContainText("1.00s / 24.00s");
    await page.getByRole("button", { name: "Step Forward" }).click();
    await expect(timestampEl).toContainText("2.00s / 24.00s");
    await page.getByRole("button", { name: "Step Backward" }).click();
    await expect(timestampEl).toContainText("1.00s / 24.00s");

    // Scrubber to t = 10.00s
    await scrubTimelineTo(page, 10_000);

    // 2. Verify all 5 scenarios in TelemetryRail update derived metrics & node health badges
    // Scenario 1: nominal at t = 10s
    await telemetryRail.locator('[data-scenario="nominal"]').click();
    await expect(
      telemetryRail.locator('[data-scenario="nominal"]')
    ).toHaveAttribute("aria-pressed", "true");
    for (const nodeId of [
      "ingress-gateway",
      "compute-rack",
      "cache-node",
      "storage-stack",
    ]) {
      await expect(
        telemetryRail.locator(`[data-node-id="${nodeId}"]`)
      ).toContainText(/healthy/i);
    }
    const nominalMetrics = await readTelemetrySnapshot(telemetryRail);
    expect(nominalMetrics.throughputRps).toBeGreaterThan(0);
    expect(nominalMetrics.failedRequests).toBe(0);

    // Scenario 2: slow-database at t = 10s -> Storage Stack degraded
    await telemetryRail.locator('[data-scenario="slow-database"]').click();
    await expect(
      telemetryRail.locator('[data-scenario="slow-database"]')
    ).toHaveAttribute("aria-pressed", "true");
    const storageRow = telemetryRail.locator('[data-node-id="storage-stack"]');
    await expect(storageRow).toContainText("Storage Stack");
    await expect(storageRow).toContainText(/degraded/i);
    const slowDbMetrics = await readTelemetrySnapshot(telemetryRail);
    expect(slowDbMetrics.latencyMs).toBeGreaterThan(nominalMetrics.latencyMs);

    // Scenario 3: node-crash at t = 10s -> Compute Rack offline; at t = 18s -> healthy
    await telemetryRail.locator('[data-scenario="node-crash"]').click();
    await expect(
      telemetryRail.locator('[data-scenario="node-crash"]')
    ).toHaveAttribute("aria-pressed", "true");
    const computeRow = telemetryRail.locator('[data-node-id="compute-rack"]');
    await expect(computeRow).toContainText("Compute Rack");
    await expect(computeRow).toContainText(/offline/i);
    const crashMetrics = await readTelemetrySnapshot(telemetryRail);
    expect(crashMetrics.failedRequests).toBeGreaterThan(0);

    await scrubTimelineTo(page, 18_000);
    await expect(computeRow).toContainText(/healthy/i);

    // Scenario 4: cache-failure at t = 10s -> Cache Node offline
    await scrubTimelineTo(page, 10_000);
    await telemetryRail.locator('[data-scenario="cache-failure"]').click();
    await expect(
      telemetryRail.locator('[data-scenario="cache-failure"]')
    ).toHaveAttribute("aria-pressed", "true");
    const cacheRow = telemetryRail.locator('[data-node-id="cache-node"]');
    await expect(cacheRow).toContainText("Cache Node");
    await expect(cacheRow).toContainText(/offline/i);

    // Scenario 5: traffic-spike at t = 10s -> raises throughput/requests & active packets while keeping draw calls < 80
    await telemetryRail.locator('[data-scenario="traffic-spike"]').click();
    await expect(
      telemetryRail.locator('[data-scenario="traffic-spike"]')
    ).toHaveAttribute("aria-pressed", "true");
    const spikeMetrics = await readTelemetrySnapshot(telemetryRail);
    expect(spikeMetrics.throughputRps).toBeGreaterThan(
      nominalMetrics.throughputRps
    );
    expect(spikeMetrics.totalRequests).toBeGreaterThan(
      nominalMetrics.totalRequests
    );
    expect(spikeMetrics.activePackets).toBeGreaterThan(0);

    // Allow rAF to render active simulation overlay packets and verify draw-call budget < 80
    await page.waitForTimeout(150);
    const drawCalls = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: { getDrawCalls: () => number };
        }
      ).__archverseEngine;
      return eng?.getDrawCalls() ?? -1;
    });
    expect(drawCalls).toBeGreaterThan(0);
    expect(drawCalls).toBeLessThan(80);

    // Verify persistent <canvas> DOM identity across all 5 scenario switches
    const sameCanvasRef = await viewportMount.evaluate((el) => {
      const win = window as unknown as {
        __archverseSimCanvasRef?: Element | null;
      };
      return win.__archverseSimCanvasRef === el.querySelector("canvas");
    });
    expect(sameCanvasRef).toBe(true);
    await expect(viewportMount.locator("canvas")).toHaveCount(1);

    // 3. Real browser WebGL context loss & restoration via WEBGL_lose_context
    const loseExtStatus = await viewportMount.evaluate((el) => {
      const canvas = el.querySelector("canvas");
      if (!canvas) {
        return { supported: false, reason: "Canvas element not found" };
      }
      const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
      if (!gl) {
        return {
          supported: false,
          reason: "Unable to acquire WebGL2/WebGL context from active canvas",
        };
      }
      const ext = gl.getExtension("WEBGL_lose_context");
      if (!ext) {
        return {
          supported: false,
          reason: "WEBGL_lose_context extension returned null",
        };
      }
      (
        window as unknown as { __archverseWebGLLoseExt?: WEBGL_lose_context }
      ).__archverseWebGLLoseExt = ext;
      return { supported: true, reason: "ok" };
    });

    if (!loseExtStatus.supported) {
      test.skip(
        true,
        `WEBGL_lose_context not supported in this Chromium context: ${loseExtStatus.reason}`
      );
    }

    await page.evaluate(() => {
      const win = window as unknown as {
        __archverseWebGLLoseExt?: WEBGL_lose_context;
      };
      win.__archverseWebGLLoseExt?.loseContext();
    });

    await expect(viewportMount).toHaveAttribute(
      "data-engine-status",
      "context-lost"
    );
    const fallbackBanner = page.getByTestId("viewport-fallback");
    await expect(fallbackBanner).toBeVisible();
    await expect(fallbackBanner).toContainText("WebGL Context Lost");

    await page.evaluate(() => {
      const win = window as unknown as {
        __archverseWebGLLoseExt?: WEBGL_lose_context;
      };
      win.__archverseWebGLLoseExt?.restoreContext();
    });

    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(fallbackBanner).toHaveCount(0);

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(desktopOverflow).toBe(false);
    expect(errors).toEqual([]);
  });

  test("keeps tablet (768x1024) and mobile (390x844) layouts overflow-free with Phase 3 TelemetryRail", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    // Tablet 768x1024
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");

    await expect(page.getByTestId("webgl-viewport-mount")).toHaveAttribute(
      "data-engine-status",
      "ready"
    );
    await page.getByRole("tab", { name: "Telemetry & Scenarios" }).click();
    const telemetryRail = page.getByTestId("telemetry-rail");
    await expect(telemetryRail).toBeVisible();

    await scrubTimelineTo(page, 10_000);
    await telemetryRail.locator('[data-scenario="node-crash"]').click();
    await expect(
      telemetryRail.locator('[data-node-id="compute-rack"]')
    ).toContainText(/offline/i);

    const tabletOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(tabletOverflow).toBe(false);

    // Mobile 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    await expect(telemetryRail).toBeVisible();
    await telemetryRail.locator('[data-scenario="slow-database"]').click();
    await expect(
      telemetryRail.locator('[data-node-id="storage-stack"]')
    ).toContainText(/degraded/i);

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);
    expect(errors).toEqual([]);
  });
});
