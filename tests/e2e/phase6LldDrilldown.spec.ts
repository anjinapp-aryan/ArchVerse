import { expect, test } from "@playwright/test";

test.describe("ArchVerse Phase 6 HLD -> LLD Interactive Drill-Down E2E & Perf", () => {
  test("drills HLD -> API Gateway LLD -> Nested Router LLD -> Back -> HLD, tests inspection, quizzes, unavailable state, and records draw-call baseline", async ({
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
    await page.goto("/lesson");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );

    const hldStats = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            getRenderStats: () => { calls: number; triangles: number; fps: number };
            selectTarget: (t: { kind: "primitive"; id: string }) => void;
          };
        }
      ).__archverseEngine;
      const stats = eng?.getRenderStats();
      eng?.selectTarget({ kind: "primitive", id: "api-gateway" });
      return stats;
    });

    expect(hldStats).toBeDefined();
    expect(hldStats!.calls).toBeLessThanOrEqual(416);

    // Select API Gateway cleanly via inspection dropdown (syncs store) and click Explore LLD
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:api-gateway");
    const drilldownBtn = page.getByTestId("lld-drilldown-button");
    await expect(drilldownBtn).toBeVisible();
    await expect(drilldownBtn).toContainText("API Gateway Internals");
    await drilldownBtn.click();

    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-api-gateway"
    );
    await expect(page.getByTestId("lld-navigation-bar")).toBeVisible();
    await expect(page.getByTestId("lld-mode-badge")).toHaveText("LLD");
    await expect(page.getByTestId("lld-context-panel")).toBeVisible();
    await expect(page.getByTestId("telemetry-lld-context-banner")).toBeVisible();

    const gwLldStats = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            getRenderStats: () => { calls: number; triangles: number; fps: number };
          };
        }
      ).__archverseEngine;
      return eng?.getRenderStats();
    });
    expect(gwLldStats).toBeDefined();

    // Pick Request Router inside LLD, inspect, toggle dependency highlight, capture visual QA shot
    await page.getByTestId("lld-pick-component-request-router").click();
    await expect(page.getByTestId("lld-selected-component")).toContainText(
      "Request Router"
    );
    await page.getByTestId("lld-highlight-dependencies").click();
    await expect(
      page.getByTestId("lld-highlight-dependencies")
    ).toHaveAttribute("aria-pressed", "true");

    await page.waitForTimeout(350);
    await page.screenshot({
      path: "playwright-report/phase6-api-gateway-lld-desktop.png",
      fullPage: false,
    });

    // Drill down to Level-2 Nested Request Router Internals
    await page.getByTestId("lld-enter-nested").click();
    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-request-router-internals"
    );
    await expect(page.getByTestId("lld-breadcrumb-2")).toContainText(
      "Request Router"
    );

    // Back returns to API Gateway LLD
    await page.getByTestId("lld-back-button").click();
    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-api-gateway"
    );

    // Answer LLD knowledge check & verify scenario injection inside LLD
    const lldQuiz = page.getByTestId("lld-quiz-gw-quiz-router");
    await expect(lldQuiz).toBeVisible();
    await lldQuiz.locator('input[type="radio"]').first().click();
    await expect(
      page.getByTestId("lld-quiz-feedback-gw-quiz-router")
    ).toBeVisible();

    await page.locator('[data-scenario="traffic-spike"]').click();

    // Return to HLD via header/breadcrumb bar and verify selection restoration
    await page.getByTestId("lld-return-hld-button").click();
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );
    await expect(
      page.getByLabel("Select Component or Connection")
    ).toHaveValue("primitive:api-gateway");

    // Verify graceful unavailable LLD notice on Client Cluster
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:client-cluster");
    await expect(page.getByTestId("lld-unavailable-inline")).toContainText(
      "LLD blueprint not available"
    );

    // Drill into Database Internals & Worker Pool Internals to verify multi-blueprint rendering
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:database-node");
    await page.getByTestId("lld-drilldown-button").click();
    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-database"
    );
    await page.waitForTimeout(350);
    await page.screenshot({
      path: "playwright-report/phase6-database-lld-desktop.png",
      fullPage: false,
    });

    await page.getByTestId("lld-return-hld-button").click();
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:worker-pool");
    await page.getByTestId("lld-drilldown-button").click();
    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-worker-pool"
    );

    console.info("[ArchVerse Phase 6 E2E Render Stats]", {
      hldCalls: hldStats?.calls,
      gwLldCalls: gwLldStats?.calls,
    });

    expect(errors).toEqual([]);
  });

  test("renders responsive HLD -> LLD drill-down cleanly on tablet and mobile viewports", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    // Tablet viewport (768x1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/lesson");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");

    await page.getByRole("tab", { name: "Inspection" }).click();
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:database-node");
    await page.getByTestId("lld-drilldown-button").click();

    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-database"
    );
    await expect(page.getByTestId("lld-navigation-bar")).toBeVisible();

    const tabletOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(tabletOverflow).toBe(false);

    // Mobile viewport (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Explanation" }).click();
    await expect(page.getByTestId("lld-context-panel")).toBeVisible();

    const mobileOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(mobileOverflow).toBe(false);

    await page.waitForTimeout(300);
    await page.screenshot({
      path: "playwright-report/phase6-database-lld-mobile.png",
      fullPage: false,
    });

    expect(errors).toEqual([]);
  });
});
