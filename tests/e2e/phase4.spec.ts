import { expect, test } from "@playwright/test";

test.describe("ArchVerse Phase 4 Scene Switching, Picking, Explode/X-Ray & Inspection E2E", () => {
  test("switches scenes persistently, picks primitives/connections, drives explode & X-Ray controls, and updates scene-aware telemetry", async ({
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
    const inspectionPanel = page.getByTestId("inspection-panel");
    const telemetryRail = page.getByTestId("telemetry-rail");

    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "demo-server-rack"
    );
    await expect(inspectionPanel).toBeVisible();

    // Capture exact <canvas> DOM identity to prove zero WebGL context recreation on scene switch
    await viewportMount.evaluate((el) => {
      const win = window as unknown as {
        __archversePhase4CanvasRef?: Element | null;
      };
      win.__archversePhase4CanvasRef = el.querySelector("canvas");
    });

    // 1. Switch scene via Blueprint Scene selector
    await page
      .getByLabel("Blueprint Scene")
      .selectOption("demo-distributed-web-platform");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "demo-distributed-web-platform"
    );

    const activeSceneId = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: { getActiveSceneId: () => string | null };
        }
      ).__archverseEngine;
      return eng?.getActiveSceneId() ?? null;
    });
    expect(activeSceneId).toBe("demo-distributed-web-platform");

    // Verify persistent <canvas> DOM identity is preserved
    const sameCanvasRef = await viewportMount.evaluate((el) => {
      const win = window as unknown as {
        __archversePhase4CanvasRef?: Element | null;
      };
      return win.__archversePhase4CanvasRef === el.querySelector("canvas");
    });
    expect(sameCanvasRef).toBe(true);
    await expect(viewportMount.locator("canvas")).toHaveCount(1);

    // Verify 16 primitives and 21 conduits are published to InspectionPanel
    await expect(inspectionPanel).toContainText("16P · 21L");

    // 2. Scrub simulation to 10.00s and verify Distributed Web Platform telemetry
    const scrubber = page.getByRole("slider", { name: "Timeline Scrubber" });
    await scrubber.fill("10000");
    await telemetryRail.locator('[data-scenario="node-crash"]').click();
    await expect(
      telemetryRail.locator('[data-node-id="service-api-1"]')
    ).toContainText(/offline/i);

    await telemetryRail.locator('[data-scenario="slow-database"]').click();
    await expect(
      telemetryRail.locator('[data-node-id="database-node"]')
    ).toContainText(/degraded/i);

    // 3. Select primitive via diagnostics API and verify InspectionPanel updates
    await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            selectTarget: (
              target:
                | { kind: "primitive"; id: string; internalPartId?: string }
                | { kind: "connection"; id: string }
                | null
            ) => void;
          };
        }
      ).__archverseEngine;
      eng?.selectTarget({ kind: "primitive", id: "database-node" });
    });

    const primDetails = page.getByTestId("inspected-primitive-details");
    await expect(primDetails).toBeVisible();
    await expect(primDetails).toContainText("Primary Database Node");
    await expect(primDetails).toContainText(/degraded/i);

    // Toggle Isolate X-Ray & Component Explode slider
    await page.getByTestId("isolate-xray-toggle").click();
    await expect(viewportMount).toContainText("X-RAY SCOPED");

    const compExplodeSlider = page.getByRole("slider", {
      name: "Component Explode Progress",
    });
    await compExplodeSlider.fill("75");
    await expect(primDetails).toContainText("75%");

    // Assembly Explode slider + X-Ray Mode switch
    const assemblyExplodeSlider = page.getByRole("slider", {
      name: "Assembly Explode Progress",
    });
    await assemblyExplodeSlider.fill("60");
    await expect(viewportMount).toContainText("EXPLODED");

    await page.getByTestId("inspection-xray-toggle").click();
    await expect(viewportMount).toContainText("X-RAY");

    // 4. Select connection via InspectionPanel quick-select and verify route details
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("connection:dwp-db-replica");
    const connDetails = page.getByTestId("inspected-connection-details");
    await expect(connDetails).toBeVisible();
    await expect(connDetails).toContainText("WAL Replication");
    await expect(connDetails).toContainText("database-node.out-repl");
    await expect(connDetails).toContainText("replica-set.in-repl");

    // 5. Drag on canvas (> 5px) must NOT clear or alter selection
    const canvas = viewportMount.locator("canvas");
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const cx = box!.x + box!.width * 0.5;
    const cy = box!.y + box!.height * 0.5;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 80, cy - 40, { steps: 6 });
    await page.mouse.up();
    await expect(connDetails).toBeVisible();

    // 6. Click on empty corner of canvas (top-left margin) to deselect, then re-verify
    await page.mouse.click(box!.x + 24, box!.y + 24);
    await expect(connDetails).toHaveCount(0);

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(desktopOverflow).toBe(false);
    expect(errors).toEqual([]);
  });

  test("supports ?scene=demo-distributed-web-platform query param and responsive mobile Inspection tab without overflow", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?scene=demo-distributed-web-platform");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "demo-distributed-web-platform"
    );

    await page.getByRole("tab", { name: "Inspection" }).click();
    const inspectionPanel = page.getByTestId("inspection-panel");
    await expect(inspectionPanel).toBeVisible();
    await expect(inspectionPanel).toContainText("16P · 21L");

    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:cache-cluster");
    await expect(page.getByTestId("inspected-primitive-details")).toContainText(
      "Distributed Cache Cluster"
    );

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);
    expect(errors).toEqual([]);
  });
});
