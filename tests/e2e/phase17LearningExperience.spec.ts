import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOT_DIR = join(process.cwd(), "docs", "phases", "phase17-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

test.describe("Phase 17 — Integrated Interactive Architecture Learning Journey", () => {
  test.beforeEach(() => test.setTimeout(90_000));

  test("complete 6-capability connected journey on desktop (1440x900) and responsive mobile (390x844)", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    // 1. Open flagship HLD Lesson 01
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/lesson");
    const mount = page.getByTestId("webgl-viewport-mount");
    await expect(mount).toHaveAttribute("data-engine-status", "ready", { timeout: 30_000 });
    await expect(mount).toHaveAttribute("data-active-scene", "lesson-request-journey");

    // Verify Learning Journey Bar is visible
    await expect(page.getByTestId("learning-journey-bar")).toBeVisible();

    // 2. Capability 1: Component Explanations + 3 Learning Depths (preserving selection!)
    const select = page.getByLabel("Select Component or Connection");
    await select.selectOption("primitive:cache-cluster");
    await page.getByTestId("component-guide-toggle").click();
    await expect(page.getByTestId("learning-depth-switcher")).toBeVisible();
    await page.getByTestId("learning-depth-beginner").click();
    await expect(page.getByTestId("learning-depth-content-beginner")).toBeVisible();
    await page.getByTestId("learning-depth-architect").click();
    await expect(page.getByTestId("learning-depth-content-architect")).toBeVisible();
    await page.getByTestId("toggle-architecture-decisions").click();
    await expect(page.getByTestId("adr-card-redis-vs-direct-db")).toBeVisible();

    // Select a connection in InspectionPanel and verify Connection Deep Explanation
    await select.selectOption("connection:conn-order-db");
    await expect(page.getByTestId("connection-deep-explanation")).toBeVisible();

    // 3. Capability 2: Interactive Request Tracing (Play / Step / Sync)
    await page.getByTestId("journey-step-trace").click();
    await expect(page.getByTestId("request-trace-body")).toBeVisible();
    await expect(page.getByTestId("trace-mode-badge")).toContainText("ARCH JOURNEY");
    await expect(page.getByTestId("trace-step-breakdown")).toBeVisible();
    await page.getByTestId("trace-next-step").click();
    await page.getByTestId("trace-span-btn-span-05").click();
    await page.screenshot({ path: join(SHOT_DIR, "1440x900-trace-and-explanations.png") });

    // 4. Capability 3: HLD -> LLD Drill-down + Conceptual Code + Cross-links
    await page.getByTestId("journey-step-lld").click();
    await expect(page.getByTestId("lld-context-panel")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("lld-code-example-toggle").click();
    await expect(page.getByTestId("lld-code-example-body")).toBeVisible();
    await expect(page.getByTestId("lld-cross-links")).toBeVisible();
    await page.screenshot({ path: join(SHOT_DIR, "1440x900-lld-conceptual-code.png") });

    // 5. Capability 4: Enter Failure Mode directly from LLD -> preserve & restore LLD context!
    await page.getByTestId("failure-learning-toggle").click();
    await expect(page.getByTestId("failure-learning-body")).toBeVisible();
    await page.getByTestId("failure-scenario-select").selectOption("redis-unavailable");
    await page.getByTestId("failure-inject-run").click();
    await expect(page.getByTestId("lesson-player")).toBeVisible();
    await expect(page.getByTestId("failure-bda-comparison")).toBeVisible();
    await expect(page.getByTestId("failure-preserved-context-banner")).toBeVisible();
    await page.screenshot({ path: join(SHOT_DIR, "1440x900-failure-demonstration.png") });

    // Return explicitly to preserved LLD context, then return to HLD
    await page.getByTestId("failure-return-context-btn").click();
    await expect(page.getByTestId("lld-context-panel")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("lld-return-hld-button").click();
    await expect(page.getByTestId("lesson-player")).toBeVisible();

    // 6. Capabilities 5 & 6: Navigate to Guided Challenge -> Progressive Hints -> Assessment -> Feedback -> Reference Comparison
    await page.getByTestId("journey-step-challenge").click();
    await expect(page).toHaveURL(/\/workbench\?challenge=/);
    await expect(page.getByTestId("wb-challenge-panel")).toHaveAttribute("data-ready", "true", { timeout: 20_000 });

    // Progressive 3-tier hint reveal
    await page.getByTestId("wb-challenge-hint").click();
    await expect(page.getByTestId("wb-hint-tier-1")).toBeVisible();

    // Check design (preview) -> Architect Feedback & Reference Comparison
    await page.getByTestId("wb-challenge-check").click();
    await expect(page.getByTestId("wb-challenge-result")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("wb-challenge-feedback")).toBeVisible();
    await page.getByTestId("wb-reference-compare-toggle").click();
    await expect(page.getByTestId("wb-reference-comparison")).toBeVisible();

    // Check Workbench Inspector Architecture Guide & Interactive Request Execution Trace
    await page.getByTestId("wb-flow-tab-traces").click();
    await expect(page.getByTestId("wb-trace-detail")).toContainText("Request Execution Trace");
    await expect(page.getByTestId("wb-trace-stepper")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("wb-trace-next").click();
    await page.screenshot({ path: join(SHOT_DIR, "1440x900-workbench-challenge-feedback.png") });

    // 7. Dashboard Personalized Learning Insights
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-learning-insights")).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: join(SHOT_DIR, "1440x900-dashboard-insights.png") });

    // 8. Responsive Mobile Check (390x844) — zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/lesson");
    await expect(page.getByTestId("learning-journey-bar")).toBeVisible({ timeout: 20_000 });
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: join(SHOT_DIR, "390x844-mobile-journey.png") });

    expect(errors).toEqual([]);
  });

  test("preserves failure context across HLD demo scene, Labs, and Workbench", async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // A. From HLD demo scene (demo-server-rack) -> failure -> return to previous scene
    await page.goto("/");
    const mount = page.getByTestId("webgl-viewport-mount");
    await expect(mount).toHaveAttribute("data-engine-status", "ready", { timeout: 30_000 });
    await expect(mount).toHaveAttribute("data-active-scene", "demo-server-rack");

    await page.getByTestId("failure-learning-toggle").click();
    await page.getByTestId("failure-scenario-select").selectOption("database-unavailable");
    await page.getByTestId("failure-inject-run").click();
    await expect(mount).toHaveAttribute("data-active-scene", "lesson-request-journey");
    await expect(page.getByTestId("failure-preserved-context-banner")).toContainText("demo-server-rack");

    await page.getByTestId("failure-return-context-btn").click();
    await expect(mount).toHaveAttribute("data-active-scene", "demo-server-rack");

    // B. From Labs -> HLD Failure Guide -> Back to Lab
    await page.goto("/labs/caching-lab");
    await expect(page.getByTestId("lab-workspace")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("lab-hld-failure-link").click();
    await expect(page).toHaveURL(/\/lesson\?failureScenario=redis-unavailable/);
    await expect(page.getByTestId("failure-return-external-link")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("failure-return-external-link").click();
    await expect(page).toHaveURL(/\/labs\/caching-lab/);

    // C. From Workbench -> HLD Failure Guide -> Back to Workbench
    await page.goto("/workbench");
    await expect(page.getByTestId("workbench-root")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("wb-hld-failure-link").click();
    await expect(page).toHaveURL(/\/lesson\?failureScenario=database-unavailable/);
    await expect(page.getByTestId("failure-return-external-link")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("failure-return-external-link").click();
    await expect(page).toHaveURL(/\/workbench/);

    expect(errors).toEqual([]);
  });
});
