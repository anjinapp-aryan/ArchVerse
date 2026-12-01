import { expect, test } from "@playwright/test";

test.describe("ArchVerse Phase 5 Lesson Player, Guided/Exploration & Experiment Telemetry E2E", () => {
  test("launches Lesson 01 from /, navigates steps, answers quiz, switches guided/exploration, inspects assemblies, and compares experiments", async ({
    page,
  }) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      } else if (msg.type() === "warning") {
        const text = msg.text();
        if (
          text.includes("duplicate") ||
          text.includes("ARIA") ||
          text.includes("Encountered two children")
        ) {
          warnings.push(text);
        }
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "demo-server-rack"
    );

    // Launch Lesson 01 from ExplanationPanel button
    await page.getByTestId("launch-request-journey-lesson").click();

    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );
    await expect(page.getByTestId("header-sheet-code")).toHaveText("AV-L01-RJ");
    await expect(page.getByTestId("lesson-flow-legend")).toBeVisible();
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 01 / 11"
    );
    await expect(page.getByTestId("lesson-step-badge")).toHaveText(
      "STEP 01 / 22"
    );
    await expect(page.getByTestId("lesson-mode-badge")).toHaveText("GUIDED");
    await expect(page.getByTestId("lesson-timeline-chapters")).toBeVisible();

    // Advance to Step 2 and then Chapter 2 (DNS Resolution)
    await page.getByRole("button", { name: "Next Lesson Step" }).click();
    await expect(page.getByTestId("lesson-step-badge")).toHaveText(
      "STEP 02 / 22"
    );
    await expect(page.getByTestId("lesson-completion-progress")).toContainText(
      "1 / 11 chapters"
    );

    await page.getByRole("button", { name: "Next Lesson Step" }).click();
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 02 / 11"
    );

    // Progressive disclosure deep dive
    await page.getByTestId("lesson-deep-dive-toggle").click();
    await expect(page.getByTestId("lesson-deep-dive-content")).toBeVisible();

    // Knowledge check interaction
    const quizCard = page.getByTestId("lesson-knowledge-check");
    await expect(quizCard).toBeVisible();
    await quizCard.locator('[data-option-id="b"]').click();
    await expect(page.getByTestId("knowledge-check-feedback")).toBeVisible();
    await expect(page.getByTestId("lesson-completion-progress")).toContainText(
      "2 / 11 chapters"
    );

    // Manual OrbitControls drag switches GUIDED -> EXPLORATION without mutating simulation time
    const timestampBefore = await page
      .getByTestId("timeline-timestamp")
      .textContent();
    const canvas = viewportMount.locator("canvas");
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const cx = box!.x + box!.width * 0.5;
    const cy = box!.y + box!.height * 0.5;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy - 30, { steps: 5 });
    await page.mouse.up();

    await expect(page.getByTestId("lesson-mode-badge")).toHaveText(
      "EXPLORATION"
    );
    await expect(page.getByTestId("timeline-timestamp")).toHaveText(
      timestampBefore!
    );

    await page.getByTestId("return-to-guided-btn").click();
    await expect(page.getByTestId("lesson-mode-badge")).toHaveText("GUIDED");

    // Inspection gating: ClientCluster has no internal assembly -> no Isolate X-Ray / Component Explode
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:client-cluster");
    const primDetails = page.getByTestId("inspected-primitive-details");
    await expect(primDetails).toBeVisible();
    await expect(primDetails).toContainText("Important Concepts");
    await expect(primDetails).toContainText("Outputs / Bidir");
    await expect(page.getByTestId("isolate-xray-toggle")).toHaveCount(0);
    await expect(
      page.getByRole("slider", { name: "Component Explode Progress" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Focus Component Camera" })
    ).toBeVisible();

    // Selecting database-node DOES show Isolate X-Ray and Component Explode
    const telemetryRail = page.getByTestId("telemetry-rail");
    await telemetryRail.locator('[data-node-id="database-node"]').click();
    await expect(primDetails).toContainText("Primary Database");
    await expect(page.getByTestId("isolate-xray-toggle")).toBeVisible();

    // Scenario comparison in TelemetryRail
    await page
      .getByRole("button", { name: /C07/i })
      .click();
    await telemetryRail.locator('[data-scenario="slow-database"]').click();
    await expect(page.getByTestId("experiment-comparison-panel")).toBeVisible();
    await expect(page.getByTestId("experiment-comparison-panel")).toContainText(
      "vs Normal Operation Comparison"
    );

    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test("renders /lesson route directly initialized to Lesson 01", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/lesson");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );
    await expect(page.getByTestId("lesson-player")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
