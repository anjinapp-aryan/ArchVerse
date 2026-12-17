import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Phase 11 / Phase 3 integration: 3D<->2D viewport toggle on the single
 * persistent renderer, shared selection, workspace lab deck, telemetry
 * reactivity, responsive layout and browser-quality gates.
 *
 * Written against the Phase 3 contract (testids + window diagnostics).
 */

interface ViewportDiagnostics {
  rendererId: number;
  rendererInstances: number;
  framesRendered: number;
  rafActive: boolean;
  contextLost: boolean;
  paused: boolean;
}

interface QualityLog {
  errors: string[];
  failedRequests: string[];
}

const SPARK_METRICS = ["rps", "p95", "errorPct", "hitPct", "queueDepth"] as const;

function attachQualityGates(page: Page): QualityLog {
  const log: QualityLog = { errors: [], failedRequests: [] };
  page.on("console", (msg) => {
    if (msg.type() === "error") log.errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => log.errors.push(`pageerror: ${err.message}`));
  const sameOrigin = (url: string) => {
    try {
      return new URL(url).origin === new URL(page.url() || "http://127.0.0.1:3000").origin;
    } catch {
      return false;
    }
  };
  page.on("requestfailed", (req) => {
    const reason = req.failure()?.errorText ?? "";
    // Navigations/reloads legitimately abort in-flight RSC/prefetch requests.
    if (reason.includes("ERR_ABORTED")) return;
    if (sameOrigin(req.url())) log.failedRequests.push(`${reason} ${req.url()}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && sameOrigin(res.url())) {
      log.failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });
  return log;
}

async function installContextLossProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __e2eContextLost?: number };
    w.__e2eContextLost = 0;
    window.addEventListener(
      "webglcontextlost",
      () => {
        w.__e2eContextLost = (w.__e2eContextLost ?? 0) + 1;
      },
      true
    );
  });
}

async function expectCleanBrowser(page: Page, log: QualityLog): Promise<void> {
  const lost = await page.evaluate(
    () => (window as unknown as { __e2eContextLost?: number }).__e2eContextLost ?? 0
  );
  expect(lost, "webglcontextlost events").toBe(0);
  expect(log.errors, "console errors / page errors").toEqual([]);
  expect(log.failedRequests, "failed same-origin requests").toEqual([]);
}

async function diagnostics(page: Page): Promise<ViewportDiagnostics> {
  return page.evaluate(() => {
    const fn = (window as unknown as {
      __archverseViewportDiagnostics?: () => ViewportDiagnostics;
    }).__archverseViewportDiagnostics;
    if (typeof fn !== "function") {
      throw new Error("__archverseViewportDiagnostics is not installed");
    }
    return fn();
  });
}

async function openRequestJourney(page: Page): Promise<Locator> {
  await page.goto("/lesson");
  const mount = page.getByTestId("webgl-viewport-mount");
  await expect(mount).toHaveAttribute("data-engine-status", "ready", { timeout: 30_000 });
  await expect(mount).toHaveAttribute("data-active-scene", "lesson-request-journey");
  return mount;
}

async function blurActiveElement(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = globalThis.document.activeElement as HTMLElement | null;
    el?.blur?.();
  });
}

async function switchMode(
  page: Page,
  mount: Locator,
  mode: "2d" | "3d",
  via: "button" | "key"
): Promise<void> {
  if (via === "button") {
    await page.getByTestId(`viewport-mode-${mode}`).click();
  } else {
    await blurActiveElement(page);
    await page.keyboard.press("v");
  }
  await expect(mount).toHaveAttribute("data-viewport-mode", mode);
  await expect(page.getByTestId(`viewport-mode-${mode}`)).toHaveAttribute("aria-pressed", "true");
  await expect(mount).toHaveAttribute("data-render-paused", mode === "2d" ? "true" : "false");
}

async function rendererId(page: Page): Promise<string | null> {
  const canvas = page.locator("canvas[data-renderer-id]");
  await expect(canvas).toHaveCount(1);
  return canvas.getAttribute("data-renderer-id");
}

async function readSparks(page: Page): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const metric of SPARK_METRICS) {
    const spark = page.getByTestId(`telemetry-spark-${metric}`);
    out[metric] = (await spark.count()) > 0 ? await spark.first().getAttribute("data-latest") : null;
  }
  return out;
}

/** Brings a locator into view, opening mobile inspector tabs if it lives in a hidden panel. */
async function ensureReachable(page: Page, target: Locator): Promise<void> {
  await expect(target).toHaveCount(1);
  if (!(await target.isVisible())) {
    const tabs = page.getByRole("tab");
    const n = await tabs.count();
    for (let i = 0; i < n && !(await target.isVisible()); i++) {
      const tab = tabs.nth(i);
      if (await tab.isVisible()) await tab.click();
    }
  }
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(0);
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth
  );
}

test.describe("Phase 11 Phase 3 — viewport toggle, labs and quality", () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(90_000);
    await installContextLossProbe(page);
  });

  test("3D <-> 2D toggle keeps one renderer, pauses rendering in 2D, persists preference", async ({ page }) => {
    const log = attachQualityGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const mount = await openRequestJourney(page);

    const toggle = page.getByTestId("viewport-mode-toggle");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("role", "group");
    await expect(page.getByTestId("viewport-mode-3d")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("viewport-mode-2d")).toBeEnabled();
    await expect(mount).toHaveAttribute("data-viewport-mode", "3d");

    const initialId = await rendererId(page);
    expect(initialId).toBeTruthy();
    const d0 = await diagnostics(page);
    expect(d0.rendererInstances).toBe(1);
    expect(d0.contextLost).toBe(false);
    expect(d0.paused).toBe(false);
    expect(String(d0.rendererId)).toBe(initialId);

    // Run the clock so the 3D loop would render if it were not paused.
    await page.getByRole("button", { name: "Play Timeline" }).click();

    // --- 3D -> 2D by button ---
    await switchMode(page, mount, "2d", "button");
    await expect(page.getByTestId("workspace-schematic-view")).toBeVisible();
    await expect(page.getByTestId("schematic-2d-viewport")).toBeVisible();
    // The WebGL host stays mounted (hidden, not unmounted).
    await expect(mount).toBeAttached();

    await page.waitForTimeout(150); // let any trailing frame flush
    const a = await diagnostics(page);
    await page.waitForTimeout(300);
    const b = await diagnostics(page);
    for (const d of [a, b]) {
      expect(d.paused).toBe(true);
      expect(d.rafActive).toBe(false);
      expect(d.contextLost).toBe(false);
      expect(d.rendererInstances).toBe(1);
    }
    expect(b.framesRendered).toBe(a.framesRendered);
    // The timeline clock keeps running in 2D (independent of the WebGL loop).
    const tsA = await page.getByTestId("timeline-timestamp").innerText();
    await expect(page.getByTestId("timeline-timestamp")).not.toHaveText(tsA, { timeout: 5_000 });

    // --- 2D -> 3D by button: rendering resumes on the same renderer ---
    await switchMode(page, mount, "3d", "button");
    await expect(page.getByTestId("workspace-schematic-view")).toHaveCount(0);
    expect(await rendererId(page)).toBe(initialId);
    await expect
      .poll(async () => (await diagnostics(page)).framesRendered, { timeout: 5_000 })
      .toBeGreaterThan(b.framesRendered);
    const c = await diagnostics(page);
    expect(c.paused).toBe(false);
    expect(c.rafActive).toBe(true);
    expect(c.rendererInstances).toBe(1);

    // --- Keyboard V toggles both ways ---
    await switchMode(page, mount, "2d", "key");
    await expect(page.getByTestId("workspace-schematic-view")).toBeVisible();
    await switchMode(page, mount, "3d", "key");
    expect(await rendererId(page)).toBe(initialId);

    // V is ignored while typing in a form field.
    const range = page.getByRole("slider", { name: "Timeline Scrubber" });
    await range.focus();
    await page.keyboard.press("v");
    await expect(mount).toHaveAttribute("data-viewport-mode", "3d");

    // Pause playback before the reload.
    await page.getByRole("button", { name: "Pause Timeline" }).click().catch(() => undefined);

    // --- Preference persists across reload ---
    await switchMode(page, mount, "2d", "button");
    expect(
      await page.evaluate(() => globalThis.localStorage.getItem("archverse.viewportMode"))
    ).toBe("2d");
    await page.reload();
    const mountAfter = page.getByTestId("webgl-viewport-mount");
    await expect(mountAfter).toHaveAttribute("data-engine-status", "ready", { timeout: 30_000 });
    await expect(mountAfter).toHaveAttribute("data-viewport-mode", "2d");
    await expect(page.getByTestId("viewport-mode-2d")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("workspace-schematic-view")).toBeVisible();
    const afterReload = await diagnostics(page);
    expect(afterReload.rendererInstances).toBe(1);
    expect(afterReload.paused).toBe(true);
    expect(afterReload.contextLost).toBe(false);

    await switchMode(page, mountAfter, "3d", "button");
    expect(
      await page.evaluate(() => globalThis.localStorage.getItem("archverse.viewportMode"))
    ).toBe("3d");

    await expectCleanBrowser(page, log);
  });

  test("selection made in 2D drives the inspector and survives 2D -> 3D -> 2D", async ({ page }) => {
    // Note: 3D canvas picking is not reliably targetable in CI; this covers the
    // shared selectedTarget path from the 2D schematic only.
    const log = attachQualityGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const mount = await openRequestJourney(page);
    await switchMode(page, mount, "2d", "button");

    const inspection = page.getByTestId("inspection-panel");
    const node = page.locator('[data-testid^="schematic-node-"]').first();
    await expect(node).toBeVisible();
    const nodeTestId = await node.getAttribute("data-testid");
    expect(nodeTestId).toBeTruthy();
    await node.click();

    const selected = page.getByTestId(nodeTestId!);
    await expect(selected).toHaveAttribute("data-selected", "true");
    await expect(inspection).not.toHaveAttribute("data-inspected-id", "");
    const inspectedId = await inspection.getAttribute("data-inspected-id");
    expect(inspectedId).toBeTruthy();
    // Exactly one node is selected.
    await expect(page.locator('[data-testid^="schematic-node-"][data-selected="true"]')).toHaveCount(1);

    await switchMode(page, mount, "3d", "button");
    await expect(inspection).toHaveAttribute("data-inspected-id", inspectedId!);

    await switchMode(page, mount, "2d", "key");
    await expect(page.getByTestId(nodeTestId!)).toHaveAttribute("data-selected", "true");
    await expect(inspection).toHaveAttribute("data-inspected-id", inspectedId!);

    await expectCleanBrowser(page, log);
  });

  test("workspace lab deck: guided highlight, chaos event lifecycle, slider moves telemetry", async ({ page }) => {
    const log = attachQualityGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRequestJourney(page);

    const deckWrapper = page.getByTestId("workspace-lab-deck");
    await ensureReachable(page, deckWrapper);
    await expect(deckWrapper.getByTestId("lab-control-deck")).toBeVisible();

    // Guided experiment -> highlighted control/trigger.
    const card = page.locator('[data-testid^="lab-experiment-"]').first();
    await card.scrollIntoViewIfNeeded();
    await card.getByRole("button").first().click();
    await expect(page.locator('[data-testid^="lab-highlight-"]').first()).toBeVisible();

    // Review finding: play -> pause at an arbitrary (off-100ms-grid) sim time
    // -> trigger must immediately show an active incident chip.
    await page.getByRole("button", { name: "Play Timeline" }).click();
    await page.waitForTimeout(1_237);
    await page.getByRole("button", { name: "Pause Timeline" }).click();
    {
      const chaosNow = page.locator('[data-testid^="lab-chaos-"][data-state="ready"]').first();
      await chaosNow.scrollIntoViewIfNeeded();
      await chaosNow.click();
      const chips = page.locator('[data-testid^="lab-active-event-"]');
      await expect(chips.first()).toBeVisible();
      await expect(chips).toHaveCount(1);
      await page.getByTestId("lab-reset").click();
      await expect(chips).toHaveCount(0);
    }

    // Seek to a deterministic mid-run position with playback paused.
    const scrubber = page.getByRole("slider", { name: "Timeline Scrubber" });
    await scrubber.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("PageUp");
    await expect(page.getByRole("button", { name: "Play Timeline" })).toBeVisible();
    await expect(page.getByTestId("timeline-timestamp")).not.toHaveText(/^0\.00s/);

    // Chaos trigger -> active event chip -> reset clears it.
    const chaos = page.locator('[data-testid^="lab-chaos-"][data-state="ready"]').first();
    await chaos.scrollIntoViewIfNeeded();
    await chaos.click();
    const activeEvents = page.locator('[data-testid^="lab-active-event-"]');
    await expect(activeEvents.first()).toBeVisible();
    await page.getByTestId("lab-reset").click();
    await expect(activeEvents).toHaveCount(0);

    // Range control -> telemetry sparkline latest value changes (same clock).
    for (const metric of SPARK_METRICS) {
      await expect(page.getByTestId(`telemetry-spark-${metric}`)).toHaveAttribute("data-latest", /^-?\d/);
    }
    const before = await readSparks(page);
    const tsBefore = await page.getByTestId("timeline-timestamp").innerText();

    const range = page
      .locator('[data-testid^="lab-control-"]:not([data-testid="lab-control-deck"]) input[type="range"]')
      .first();
    await range.scrollIntoViewIfNeeded();
    const v0 = await range.inputValue();
    await range.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    if ((await range.inputValue()) === v0) {
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    }
    expect(await range.inputValue()).not.toBe(v0);
    // Clock must not have moved: only the intervention differs.
    await expect(page.getByTestId("timeline-timestamp")).toHaveText(tsBefore);

    await expect
      .poll(async () => {
        const after = await readSparks(page);
        return SPARK_METRICS.some((m) => after[m] !== before[m]);
      }, { timeout: 5_000 })
      .toBe(true);

    // Reset returns telemetry to baseline at the same time position.
    await page.getByTestId("lab-reset").click();
    await expect.poll(() => readSparks(page), { timeout: 5_000 }).toEqual(before);

    await expectCleanBrowser(page, log);
  });

  for (const width of [1440, 1024, 768, 390, 360] as const) {
    test(`responsive ${width}px: no horizontal overflow; toggle and lab deck reachable`, async ({ page }) => {
      const log = attachQualityGates(page);
      const height = width >= 1024 ? 900 : width === 768 ? 1024 : 844;
      await page.setViewportSize({ width, height });
      const mount = await openRequestJourney(page);

      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

      await ensureReachable(page, page.getByTestId("viewport-mode-toggle"));
      await ensureReachable(page, page.getByTestId("workspace-lab-deck"));
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

      // 2D mode must not introduce overflow either.
      await page.getByTestId("viewport-mode-toggle").scrollIntoViewIfNeeded();
      await switchMode(page, mount, "2d", "button");
      await expect(page.getByTestId("workspace-schematic-view")).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
      const d = await diagnostics(page);
      expect(d.rendererInstances).toBe(1);
      expect(d.contextLost).toBe(false);

      await expectCleanBrowser(page, log);
    });
  }
});
