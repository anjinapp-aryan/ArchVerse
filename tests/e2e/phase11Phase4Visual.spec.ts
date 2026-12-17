import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Phase 11.4 visual QA: responsive layout, overlap, overflow and deck behaviour
 * on the lesson-request-journey scene. Screenshots are written to SHOT_DIR
 * (outside test-results, which Playwright wipes at the start of every run).
 */

const SHOT_DIR = join(process.cwd(), "docs", "phases", "phase11-4-screenshots");
mkdirSync(SHOT_DIR, { recursive: true });

const SPARK_METRICS = ["rps", "p95", "errorPct", "hitPct", "queueDepth"] as const;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

async function openScene(page: Page, w: number, h: number): Promise<Locator> {
  await page.setViewportSize({ width: w, height: h });
  await page.goto("/lesson");
  const mount = page.getByTestId("webgl-viewport-mount");
  await expect(mount).toHaveAttribute("data-engine-status", "ready", { timeout: 30_000 });
  await expect(mount).toHaveAttribute("data-active-scene", "lesson-request-journey");
  return mount;
}

async function setMode(page: Page, mount: Locator, mode: "2d" | "3d"): Promise<void> {
  const btn = page.getByTestId(`viewport-mode-${mode}`);
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await expect(mount).toHaveAttribute("data-viewport-mode", mode);
  if (mode === "2d") await expect(page.getByTestId("schematic-2d-viewport")).toBeVisible();
  await page.waitForTimeout(400);
}

async function shot(page: Page, w: number, h: number, mode: string): Promise<void> {
  await page.screenshot({ path: join(SHOT_DIR, `${w}x${h}-${mode}.png`), fullPage: true });
}

async function reveal(page: Page, target: Locator): Promise<void> {
  if (!(await target.isVisible())) {
    const tabs = page.getByRole("tab");
    const n = await tabs.count();
    for (let i = 0; i < n && !(await target.isVisible()); i++) {
      const tab = tabs.nth(i);
      if (await tab.isVisible()) await tab.click();
    }
  }
  await target.scrollIntoViewIfNeeded();
}

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

async function rectOf(page: Page, testId: string): Promise<Rect | null> {
  return page.evaluate((id) => {
    const el = globalThis.document.querySelector(`[data-testid="${id}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  }, testId);
}

function intersects(a: Rect, b: Rect): boolean {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const m = await page.evaluate(() => {
    const doc = globalThis.document;
    const vw = globalThis.innerWidth;
    const out: Record<string, { right: number; scrollW: number; clientW: number } | null> = {};
    for (const id of ["schematic-2d-viewport", "workspace-lab-deck", "viewport-toolbar", "canvas-metrics-strip"]) {
      const el = doc.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
      out[id] = el
        ? { right: el.getBoundingClientRect().right, scrollW: el.scrollWidth, clientW: el.clientWidth }
        : null;
    }
    return { docScroll: doc.documentElement.scrollWidth, vw, out };
  });
  expect(m.docScroll, "document scrollWidth <= innerWidth").toBeLessThanOrEqual(m.vw);
  for (const [id, v] of Object.entries(m.out)) {
    if (!v) continue;
    expect(v.right, `${id} right edge <= innerWidth`).toBeLessThanOrEqual(m.vw + 1);
    if (id === "schematic-2d-viewport") {
      expect(v.scrollW, "schematic scrollWidth <= clientWidth").toBeLessThanOrEqual(v.clientW + 1);
    }
  }
}

async function readSparks(page: Page): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const metric of SPARK_METRICS) {
    const s = page.getByTestId(`telemetry-spark-${metric}`);
    out[metric] = (await s.count()) > 0 ? await s.first().getAttribute("data-latest") : null;
  }
  return out;
}

test.describe("Phase 11.4 visual QA", () => {
  test.beforeEach(() => test.setTimeout(90_000));

  test("1440x900 3D + deck expanded", async ({ page }) => {
    const errors = collectErrors(page);
    const mount = await openScene(page, 1440, 900);
    await setMode(page, mount, "3d");
    const deck = page.getByTestId("workspace-lab-deck");
    await expect(deck).toBeVisible();
    await shot(page, 1440, 900, "3d");
    await expect(deck).toHaveAttribute("data-collapsed", "false");
    const box = await mount.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(360);
    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("1440x900 2D", async ({ page }) => {
    const errors = collectErrors(page);
    const mount = await openScene(page, 1440, 900);
    await setMode(page, mount, "2d");
    await shot(page, 1440, 900, "2d");
    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("1440x760 short: deck auto-compacts, viewport stays tall", async ({ page }) => {
    const errors = collectErrors(page);
    const mount = await openScene(page, 1440, 760);
    await setMode(page, mount, "3d");
    const deck = page.getByTestId("workspace-lab-deck");
    await expect(deck).toBeVisible();
    await shot(page, 1440, 760, "3d");
    await expect(deck).toHaveAttribute("data-collapsed", "true");
    const box = await mount.boundingBox();
    expect(box!.height, "viewport mount height").toBeGreaterThanOrEqual(360);
    await setMode(page, mount, "2d");
    await shot(page, 1440, 760, "2d");
    const sbox = await page.getByTestId("schematic-2d-viewport").boundingBox();
    expect(sbox!.height, "schematic height").toBeGreaterThanOrEqual(360);
    expect(errors).toEqual([]);
  });

  for (const w of [1024, 768] as const) {
    for (const mode of ["2d", "3d"] as const) {
      test(`${w}x900 ${mode}`, async ({ page }) => {
        const errors = collectErrors(page);
        const mount = await openScene(page, w, 900);
        await setMode(page, mount, mode);
        await shot(page, w, 900, mode);

        // Toolbar buttons must be the topmost element at their centre.
        for (const m of ["2d", "3d"] as const) {
          const hit = await page.evaluate((id) => {
            const el = globalThis.document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
            if (!el) return "missing";
            const r = el.getBoundingClientRect();
            const top = globalThis.document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return top && (top === el || el.contains(top)) ? "ok" : `covered by ${top?.tagName}[${top?.getAttribute("data-testid")}]`;
          }, `viewport-mode-${m}`);
          expect(hit, `viewport-mode-${m} hit test`).toBe("ok");
        }
        await page.getByTestId(`viewport-mode-${mode === "2d" ? "3d" : "2d"}`).click();
        await page.getByTestId(`viewport-mode-${mode}`).click();
        await expect(mount).toHaveAttribute("data-viewport-mode", mode);

        const toolbar = await rectOf(page, "viewport-toolbar");
        const strip = await rectOf(page, "canvas-metrics-strip");
        if (toolbar && strip) {
          expect(intersects(toolbar, strip), `metrics strip overlaps toolbar ${JSON.stringify({ toolbar, strip })}`).toBe(false);
        }
        await assertNoHorizontalOverflow(page);
        expect(errors).toEqual([]);
      });
    }
  }

  for (const [w, h] of [
    [390, 844],
    [360, 780],
  ] as const) {
    test(`${w}x${h} 2D + deck: no horizontal overflow`, async ({ page }) => {
      const errors = collectErrors(page);
      const mount = await openScene(page, w, h);
      await setMode(page, mount, "2d");
      await shot(page, w, h, "2d");
      await reveal(page, page.getByTestId("workspace-lab-deck"));
      await expect(page.getByTestId("workspace-lab-deck")).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, w, h, "2d-deck");
      await assertNoHorizontalOverflow(page);
      // Also verify with deck expanded.
      const deck = page.getByTestId("workspace-lab-deck");
      if ((await deck.getAttribute("data-collapsed")) === "true") {
        await deck.getByRole("button", { name: /expand/i }).click();
        await expect(deck).toHaveAttribute("data-collapsed", "false");
        await page.waitForTimeout(200);
        await shot(page, w, h, "2d-deck-expanded");
        await assertNoHorizontalOverflow(page);
      }
      expect(errors).toEqual([]);
    });
  }

  test("interaction smoke: slider, chaos, summary, telemetry, reset", async ({ page }) => {
    const errors = collectErrors(page);
    const mount = await openScene(page, 1440, 760);
    await setMode(page, mount, "3d");
    const deck = page.getByTestId("workspace-lab-deck");
    await reveal(page, deck);
    if ((await deck.getAttribute("data-collapsed")) === "true") {
      await deck.getByRole("button", { name: /expand/i }).click();
    }
    await expect(deck).toHaveAttribute("data-collapsed", "false");

    // Pause at a deterministic mid-run position.
    const scrubber = page.getByRole("slider", { name: "Timeline Scrubber" });
    await scrubber.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("PageUp");
    await page.waitForTimeout(300);

    const summary = page.getByTestId("lab-deck-summary");
    await expect(summary).toHaveAttribute("data-dirty", "false");
    const before = await readSparks(page);

    const range = page
      .locator('[data-testid^="lab-control-"]:not([data-testid="lab-control-deck"]) input[type="range"]')
      .first();
    await range.scrollIntoViewIfNeeded();
    const v0 = await range.inputValue();
    await range.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    if ((await range.inputValue()) === v0) for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    expect(await range.inputValue()).not.toBe(v0);
    await expect(summary).toHaveAttribute("data-dirty", "true");

    const chaos = page.locator('[data-testid^="lab-chaos-"][data-state="ready"]').first();
    await chaos.scrollIntoViewIfNeeded();
    await chaos.click();
    await expect(page.locator('[data-testid^="lab-active-event-"]').first()).toBeVisible();
    await expect(summary).toContainText(/incident/i);
    await page.screenshot({ path: join(SHOT_DIR, "1440x760-smoke-active.png"), fullPage: true });

    await expect
      .poll(async () => {
        const after = await readSparks(page);
        return SPARK_METRICS.some((m) => after[m] !== before[m]);
      }, { timeout: 5_000 })
      .toBe(true);

    await page.getByTestId("lab-reset").click();
    await expect(page.locator('[data-testid^="lab-active-event-"]')).toHaveCount(0);
    await expect(summary).toHaveAttribute("data-dirty", "false");
    await expect.poll(() => readSparks(page), { timeout: 5_000 }).toEqual(before);
    expect(errors).toEqual([]);
  });
});
