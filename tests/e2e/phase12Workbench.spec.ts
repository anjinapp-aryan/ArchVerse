import { expect, test, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SHOTS = path.resolve("docs/phases/phase12-screenshots");

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

async function openWorkbench(page: Page, query = ""): Promise<void> {
  await page.goto(`/workbench${query}`);
  await expect(page.getByTestId("workbench-root")).toBeVisible();
  await expect(page.getByTestId("workbench-canvas")).toBeVisible();
}

async function nodeCount(page: Page): Promise<number> {
  return page.locator('[data-testid^="wb-node-"]:not([data-testid^="wb-node-issue-"]):not([data-testid^="wb-node-status-"])').count();
}

/** Click a palette item; on narrow screens switch to the Palette tab first. */
async function addNode(page: Page, kind: string): Promise<void> {
  const item = page.getByTestId(`palette-item-${kind}`);
  await revealPalette(page);
  const before = await nodeCount(page);
  await item.click();
  await expect.poll(() => nodeCount(page)).toBe(before + 1);
}

async function revealPalette(page: Page): Promise<void> {
  const search = page.getByTestId("workbench-palette-search");
  if (await search.isVisible()) return;
  const tab = page.getByTestId("wb-tab-palette");
  if (await tab.isVisible()) await tab.click();
  if (!(await search.isVisible())) await page.getByRole("button", { name: /show components/i }).click();
  await expect(search).toBeVisible();
}

async function loadTemplate(page: Page, id: string): Promise<void> {
  await revealPalette(page);
  await page.getByTestId(`template-${id}`).click();
}

async function selectNode(page: Page, id: string): Promise<void> {
  // Palette-placed nodes sit close together and edge hit-areas can overlap them, so
  // select through the node element itself rather than by pointer coordinates.
  const node = page.getByTestId(`wb-node-${id}`);
  await node.evaluate((el) => {
    const wrapper = el.closest(".react-flow__node") as HTMLElement;
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      wrapper.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, view: window }));
    }
  });
  await expect(node).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("workbench-inspector")).toBeVisible();
}

async function connect(page: Page, from: string, to: string): Promise<void> {
  await selectNode(page, from);
  await page.getByTestId("inspector-connect-target").selectOption(to);
  await page.getByTestId("inspector-connect-button").click();
  await expect(page.getByTestId("inspector-connect-error")).toHaveCount(0);
}

async function setRange(locator: Locator, value: number): Promise<void> {
  await locator.evaluate((el, v) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, String(v));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function simSeconds(page: Page): Promise<number> {
  const text = (await page.getByTestId("sim-time").textContent()) ?? "";
  const m = /([\d.]+)\s*s?\s*\//.exec(text);
  return m ? Number(m[1]) : Number.NaN;
}

async function fastForward(page: Page): Promise<void> {
  const speed = page.getByTitle("Toggle playback speed");
  if (((await speed.textContent()) ?? "").trim() !== "4x") await speed.click();
}

const NODES = [
  ["ClientCluster", "client-cluster-1"],
  ["APIGateway", "api-gateway-1"],
  ["LoadBalancer", "load-balancer-1"],
  ["ServiceNode", "service-node-1"],
  ["CacheNode", "cache-node-1"],
  ["DatabaseNode", "database-node-1"],
] as const;

test.describe("Phase 12 Architecture Workbench", () => {
  test("full journey: build, validate, save, reload, simulate, experiment, export/import", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(15_000);
    const errors = trackErrors(page);
    await openWorkbench(page);
    await expect(page.getByTestId("workbench-empty-state")).toBeVisible();
    await expect(page.getByTestId("wb-save-status")).toHaveText("Not saved yet");

    for (const [kind] of NODES) await addNode(page, kind);
    await expect(page.getByTestId("workbench-empty-state")).toHaveCount(0);
    for (const [, id] of NODES) await expect(page.getByTestId(`wb-node-${id}`)).toBeVisible();

    // Before connecting: validation reports errors.
    const summary = page.getByTestId("validation-summary");
    await expect(summary).not.toContainText(/\b0 errors?\b/i);
    await expect(
      page.locator('[data-testid="validation-issue-NO_PATH"], [data-testid^="validation-issue-DISCONNECTED"], [data-testid^="validation-issue-"]').first()
    ).toBeVisible();

    const ids = NODES.map((n) => n[1]);
    for (let i = 0; i < ids.length - 1; i += 1) await connect(page, ids[i]!, ids[i + 1]!);
    await expect(summary).toContainText(/\b0 errors?\b/i);

    // Configure cache capacity and service concurrency.
    await selectNode(page, "cache-node-1");
    const cap = page.getByTestId("inspector-field-cacheCapacity");
    await cap.fill("2000");
    await cap.press("Enter");
    await selectNode(page, "cache-node-1");
    await expect(page.getByTestId("inspector-field-cacheCapacity")).toHaveValue("2000");
    await selectNode(page, "service-node-1");
    const conc = page.getByTestId("inspector-field-concurrency");
    await conc.fill("12");
    await conc.press("Enter");
    await selectNode(page, "service-node-1");
    await expect(page.getByTestId("inspector-field-concurrency")).toHaveValue("12");
    await expect(summary).toContainText(/\b0 errors?\b/i);

    // Rename + save.
    const name = page.getByTestId("wb-name-input");
    await name.fill("QA Journey Architecture");
    await name.press("Enter");
    await page.getByTestId("wb-save").click();
    await expect(page.getByTestId("wb-save-status")).toHaveText("Saved");
    await expect(page).toHaveURL(/[?&]id=/);

    // Reload keeps the document.
    await page.reload();
    await expect(page.getByTestId("workbench-root")).toBeVisible();
    await expect(page.getByTestId("wb-name-input")).toHaveValue("QA Journey Architecture");
    await expect(page.getByTestId("wb-node-database-node-1")).toBeVisible();
    expect(await nodeCount(page)).toBe(6);
    await expect(page.getByTestId("wb-save-status")).toHaveText("Saved");

    // Open through the library dialog.
    await page.getByTestId("wb-open").click();
    const dialog = page.getByTestId("wb-library-dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-testid^="wb-library-item-"]').filter({ hasText: "QA Journey Architecture" }).first().waitFor();
    await dialog.locator('[data-testid^="wb-library-open-"]').first().click();
    await expect(dialog).toHaveCount(0);
    expect(await nodeCount(page)).toBeGreaterThanOrEqual(6);

    // Simulation.
    await expect(page.getByTestId("workbench-sim-panel")).toBeVisible();
    await page.getByTestId("sim-play").click();
    await fastForward(page);
    await expect.poll(() => simSeconds(page), { timeout: 20_000 }).toBeGreaterThan(3);
    await page.getByTestId("sim-pause").click();
    await expect(page.getByTestId("sim-node-row-service-node-1")).toBeVisible();
    await expect(page.getByTestId("sim-metric-rps")).toBeVisible();
    const metricNow = async (id: string) => {
      const label = (await page.getByTestId(`sim-metric-${id}`).locator("[aria-label]").first().getAttribute("aria-label")) ?? "";
      return Number(/current ([\d.]+)/.exec(label)?.[1] ?? Number.NaN);
    };
    expect(await metricNow("rps")).toBeGreaterThan(0);
    await expect(page.getByTestId("sim-compare")).toContainText(/no experiment/i);

    // Traffic experiment.
    await setRange(page.getByTestId("sim-rps"), 300);
    await expect(page.getByTestId("sim-experiment-list")).toContainText("300");
    await expect(page.getByTestId("sim-compare").locator("table")).toBeVisible();
    await expect(page.getByTestId("sim-compare")).toContainText("Baseline");

    // Chaos: kill the service.
    await page.getByTestId("sim-chaos-target").selectOption("service-node-1");
    await page.getByTestId("sim-chaos-kill").click();
    await expect(page.getByTestId("sim-experiment-list")).toContainText(/kill/i);
    await page.getByTestId("sim-play").click();
    await expect
      .poll(async () => ((await page.getByTestId("sim-node-row-service-node-1").textContent()) ?? "").toLowerCase(), { timeout: 30_000 })
      .toMatch(/offline|down|failed|dead|crit/);
    await expect.poll(() => metricNow("error"), { timeout: 30_000 }).toBeGreaterThan(0);
    await page.getByTestId("sim-pause").click();

    // Reset.
    await page.getByTestId("sim-reset").click();
    await expect.poll(() => simSeconds(page)).toBe(0);
    await expect(page.getByTestId("sim-experiment-list")).toHaveCount(0);
    await expect(page.getByTestId("sim-compare")).toContainText(/no experiment/i);

    // Export.
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("wb-export").click()]);
    const exportPath = testInfo.outputPath("export.json");
    await download.saveAs(exportPath);
    const exported = JSON.parse(fs.readFileSync(exportPath, "utf8"));
    expect(exported.schemaVersion).toBe(1);
    expect(exported.nodes).toHaveLength(6);

    // Re-import: new unsaved doc.
    await page.getByTestId("wb-import-input").setInputFiles(exportPath);
    await expect(page.getByTestId("wb-import-error")).toHaveCount(0);
    await expect(page.getByTestId("wb-name-input")).toHaveValue("QA Journey Architecture");
    await expect(page.getByTestId("wb-save-status")).toHaveText("Not saved yet");
    await expect(page).not.toHaveURL(/[?&]id=/);
    expect(await nodeCount(page)).toBe(6);

    // Invalid import.
    const bad = testInfo.outputPath("bad.json");
    fs.writeFileSync(bad, JSON.stringify({ schemaVersion: 2 }));
    await page.getByTestId("wb-import-input").setInputFiles(bad);
    await expect(page.getByTestId("wb-import-error")).toBeVisible();
    expect(await nodeCount(page)).toBe(6);

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("editing: move, duplicate, delete, undo/redo, edge delete, fit, invalid connect", async ({ page }) => {
    const errors = trackErrors(page);
    await openWorkbench(page);
    await addNode(page, "ClientCluster");
    await addNode(page, "APIGateway");
    await addNode(page, "DatabaseNode");

    // Drag-move a node.
    const node = page.getByTestId("wb-node-api-gateway-1");
    const before = await node.boundingBox();
    expect(before).not.toBeNull();
    await page.mouse.move(before!.x + 40, before!.y + 6);
    await page.mouse.down();
    await page.mouse.move(before!.x + 40, before!.y + 106, { steps: 8 });
    await page.mouse.move(before!.x + 100, before!.y + 126, { steps: 8 });
    await page.mouse.up();
    const after = await node.boundingBox();
    expect(Math.abs(after!.y - before!.y) + Math.abs(after!.x - before!.x)).toBeGreaterThan(40);

    // Duplicate / delete / undo / redo.
    await selectNode(page, "api-gateway-1");
    await page.getByTestId("wb-duplicate").click();
    await expect.poll(() => nodeCount(page)).toBe(4);
    await page.getByTestId("wb-delete").click();
    await expect.poll(() => nodeCount(page)).toBe(3);
    await page.getByTestId("wb-undo").click();
    await expect.poll(() => nodeCount(page)).toBe(4);
    await page.getByTestId("wb-redo").click();
    await expect.poll(() => nodeCount(page)).toBe(3);
    await page.getByTestId("wb-undo").click();
    await expect.poll(() => nodeCount(page)).toBe(4);

    // Connect then delete an edge via canvas selection.
    await connect(page, "client-cluster-1", "api-gateway-1");
    const edge = page.locator(".react-flow__edge").first();
    await expect(edge).toHaveCount(1);
    // Deselect (the inspector connect auto-selects the new edge), then select by clicking the edge.
    await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(0);
    await expect(async () => {
      await edge.locator("path").first().click({ force: true });
      await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1, { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    await page.getByTestId("wb-delete").click();
    await expect(page.locator(".react-flow__edge")).toHaveCount(0);

    await page.getByTestId("wb-fit").click();
    await expect(page.getByTestId("wb-node-database-node-1")).toBeVisible();

    // Invalid connection explains itself.
    await selectNode(page, "database-node-1");
    await page.getByTestId("inspector-connect-target").selectOption("client-cluster-1");
    await page.getByTestId("inspector-connect-button").click();
    await expect(page.getByTestId("inspector-connect-error")).toBeVisible();
    await expect(page.getByTestId("inspector-connect-error")).not.toBeEmpty();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("canvas connect by dragging handles", async ({ page }) => {
    const errors = trackErrors(page);
    await openWorkbench(page);
    await addNode(page, "ClientCluster");
    await addNode(page, "APIGateway");
    // Spread the nodes so handles are clear of one another.
    const a = page.getByTestId("wb-node-client-cluster-1");
    const ab = (await a.boundingBox())!;
    await page.mouse.move(ab.x + 40, ab.y + 6);
    await page.mouse.down();
    await page.mouse.move(ab.x - 160, ab.y - 60, { steps: 10 });
    await page.mouse.up();
    const b = page.getByTestId("wb-node-api-gateway-1");
    const bb = (await b.boundingBox())!;
    await page.mouse.move(bb.x + 40, bb.y + 6);
    await page.mouse.down();
    await page.mouse.move(bb.x + 140, bb.y + 60, { steps: 10 });
    await page.mouse.up();

    const src = (await a.locator(".react-flow__handle-right").boundingBox())!;
    const dst = (await b.locator(".react-flow__handle-left").boundingBox())!;
    await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
    await page.mouse.down();
    await page.mouse.move(dst.x - 40, dst.y + dst.height / 2, { steps: 10 });
    await page.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(page.locator(".react-flow__edge")).toHaveCount(1);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  const TEMPLATES = ["three-tier", "scalable-web", "microservices", "cache-aside", "event-driven", "read-heavy"];
  for (const id of TEMPLATES) {
    test(`template ${id} loads valid`, async ({ page }) => {
      const errors = trackErrors(page);
      await openWorkbench(page);
      await loadTemplate(page, id);
      await expect.poll(() => nodeCount(page)).toBeGreaterThan(2);
      await expect(page.getByTestId("validation-summary")).toContainText(/\b0 errors?\b/i);
      if (id === "microservices") {
        await expect(page.getByTestId("sim-coverage")).toContainText(/not simulated/i);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }

  test("library: save two, duplicate, delete with confirm", async ({ page }) => {
    const errors = trackErrors(page);
    const stamp = Date.now().toString(36);
    await openWorkbench(page);
    const saveAs = async (templateId: string, name: string) => {
      await loadTemplate(page, templateId);
      const input = page.getByTestId("wb-name-input");
      await input.fill(name);
      await input.press("Enter");
      await page.getByTestId("wb-save").click();
      await expect(page.getByTestId("wb-save-status")).toHaveText("Saved");
    };
    await saveAs("three-tier", `Lib A ${stamp}`);
    // New doc (clean, so no discard prompt expected) then second save.
    await page.getByTestId("wb-new").click();
    await expect(page.getByTestId("workbench-empty-state")).toBeVisible();
    await saveAs("cache-aside", `Lib B ${stamp}`);

    await page.getByTestId("wb-open").click();
    const dialog = page.getByTestId("wb-library-dialog");
    const rowA = dialog.locator('[data-testid^="wb-library-item-"]').filter({ hasText: `Lib A ${stamp}` });
    const rowB = dialog.locator('[data-testid^="wb-library-item-"]').filter({ hasText: `Lib B ${stamp}` });
    await expect(rowA).toHaveCount(1);
    await expect(rowB).toHaveCount(1);

    const countRows = () => dialog.locator('[data-testid^="wb-library-item-"]').count();
    const rowsBefore = await countRows();
    await rowA.locator('[data-testid^="wb-library-duplicate-"]').click();
    await expect.poll(countRows).toBe(rowsBefore + 1);

    await rowB.locator('[data-testid^="wb-library-delete-"]').click();
    await page.getByTestId("wb-confirm-delete").click();
    await expect(rowB).toHaveCount(0);
    await expect(rowA.first()).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  const SIZES = [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [360, 740],
  ] as const;
  for (const [w, h] of SIZES) {
    test(`responsive ${w}x${h}`, async ({ page }) => {
      test.setTimeout(90_000);
      const errors = trackErrors(page);
      await page.setViewportSize({ width: w, height: h });
      await openWorkbench(page);
      await loadTemplate(page, "scalable-web");
      await expect.poll(() => nodeCount(page)).toBeGreaterThan(3);
      const before = await nodeCount(page);
      await addNode(page, "CacheNode");
      expect(await nodeCount(page)).toBe(before + 1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await expect(page.getByTestId("wb-save")).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(SHOTS, `workbench-${w}.png`), fullPage: false });

      if (w === 1440) {
        await page.getByTestId("sim-play").click();
        await fastForward(page);
        await expect.poll(() => simSeconds(page), { timeout: 20_000 }).toBeGreaterThan(5);
        await page.screenshot({ path: path.join(SHOTS, "workbench-1440-simulating.png"), fullPage: false });
      } else if (w < 768) {
        await page.getByTestId("wb-tab-simulate").click();
        await expect(page.getByTestId("sim-play")).toBeVisible();
        await page.getByTestId("wb-tab-inspect").click();
        await expect(page.getByTestId("workbench-inspector")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }

  test("no WebGL canvas on /workbench", async ({ page }) => {
    await openWorkbench(page, "");
    await page.getByTestId("empty-template-scalable-web").click();
    await expect.poll(() => nodeCount(page)).toBeGreaterThan(3);
    const info = await page.evaluate(() => {
      const canvases = Array.from(document.querySelectorAll("canvas"));
      return canvases.map((c) => {
        const probe = document.createElement("canvas");
        void probe;
        return { w: c.width, h: c.height, hasGl: !!(c as HTMLCanvasElement & { __gl?: unknown }).__gl };
      });
    });
    expect(info).toEqual([]);
    await expect(page.locator(".react-flow__renderer")).toHaveCount(1);
  });
});
