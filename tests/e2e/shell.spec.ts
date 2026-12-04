import { expect, test } from "@playwright/test";

test.describe("ArchVerse Drafting-Sheet Shell Smoke Tests (Phase 2)", () => {
  test("renders desktop shell regions, attached WebGL renderer, and interactive controls without errors", async ({
    page,
    browser,
  }) => {
    // Software-WebGL CI runners render far slower than local GPUs.
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const header = page.getByTestId("drafting-header");
    const viewportMount = page.getByTestId("webgl-viewport-mount");
    const transport = page.getByTestId("timeline-transport");
    const explanation = page.getByTestId("explanation-panel");
    const telemetry = page.getByTestId("telemetry-rail");

    await expect(header).toBeVisible();
    await expect(viewportMount).toBeVisible();
    await expect(viewportMount).toHaveAttribute(
      "data-renderer-slot",
      "archverse-persistent-webgl-slot"
    );
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(transport).toBeVisible();
    await expect(explanation).toBeVisible();
    await expect(telemetry).toBeVisible();

    const mountBox = await viewportMount.boundingBox();
    expect(mountBox).not.toBeNull();
    expect(mountBox!.width).toBeGreaterThan(400);
    expect(mountBox!.height).toBeGreaterThan(300);

    // Verify single persistent WebGL <canvas> is mounted in Phase 2
    await expect(viewportMount.locator("canvas")).toHaveCount(1);

    // Tag the DOM mount and canvas nodes to prove exact DOM identity persists across navigation
    await viewportMount.evaluate((el) => {
      const win = window as unknown as {
        __archverseMountRef?: Element;
        __archverseCanvasRef?: Element | null;
      };
      win.__archverseMountRef = el;
      win.__archverseCanvasRef = el.querySelector("canvas");
    });

    // Step forward and jump to Phase 2 (6.00s) to verify synchronized explanation shell
    await page.getByRole("button", { name: "Step Forward" }).click();
    await expect(page.getByTestId("timeline-timestamp")).toContainText(
      "1.00s / 24.00s"
    );

    await page
      .getByRole("button", { name: /P2 · Load Distribution & Compute/i })
      .click();
    await expect(page.getByTestId("timeline-timestamp")).toContainText(
      "6.00s / 24.00s"
    );
    await expect(explanation).toContainText("PHASE 02 / 04");

    // Navigate domains and toggle HLD/LLD + inspection controls (Explode / X-Ray)
    await page
      .getByLabel("Learning Domain")
      .selectOption("distributed-systems");
    await page.getByRole("button", { name: /LLD/i }).click();
    await expect(viewportMount).toContainText("SCOPE: lld");

    await page.getByRole("button", { name: /Explode/i }).click();
    await expect(viewportMount).toContainText("EXPLODED");

    await page.getByRole("button", { name: /X-Ray/i }).click();
    await expect(viewportMount).toContainText("X-RAY");

    const sameRefs = await viewportMount.evaluate((el) => {
      const win = window as unknown as {
        __archverseMountRef?: Element;
        __archverseCanvasRef?: Element | null;
      };
      return (
        win.__archverseMountRef === el &&
        win.__archverseCanvasRef === el.querySelector("canvas")
      );
    });
    expect(sameRefs).toBe(true);
    await expect(viewportMount.locator("canvas")).toHaveCount(1);

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(desktopOverflow).toBe(false);
    expect(browser.version().length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("renders responsive tablet layout (768x1024) with attached WebGL canvas and zero horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(page.getByTestId("drafting-header")).toBeVisible();
    await expect(viewportMount).toBeVisible();
    await expect(viewportMount).toHaveAttribute(
      "data-renderer-slot",
      "archverse-persistent-webgl-slot"
    );
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(page.getByTestId("timeline-transport")).toBeVisible();
    await expect(page.getByTestId("explanation-panel")).toBeVisible();

    await page
      .getByRole("tab", { name: "Telemetry & Scenarios" })
      .click();
    await expect(page.getByTestId("telemetry-rail")).toBeVisible();
    await expect(viewportMount.locator("canvas")).toHaveCount(1);

    const tabletOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(tabletOverflow).toBe(false);
  });

  test("renders responsive mobile layout (390x844) with attached WebGL canvas and zero horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(page.getByTestId("drafting-header")).toBeVisible();
    await expect(viewportMount).toBeVisible();
    await expect(viewportMount).toHaveAttribute(
      "data-renderer-slot",
      "archverse-persistent-webgl-slot"
    );
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready");
    await expect(viewportMount).toHaveAttribute(
      "data-mount-status",
      "renderer-attached"
    );
    await expect(page.getByTestId("timeline-transport")).toBeVisible();
    await expect(page.getByTestId("explanation-panel")).toBeVisible();

    await page
      .getByRole("tab", { name: "Telemetry & Scenarios" })
      .click();
    await expect(page.getByTestId("telemetry-rail")).toBeVisible();
    await expect(viewportMount.locator("canvas")).toHaveCount(1);

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);
  });
});
