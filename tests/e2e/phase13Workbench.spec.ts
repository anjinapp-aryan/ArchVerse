import { expect, test, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SHOTS = path.resolve("docs/phases/phase13-screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

async function openWorkbench(page: Page): Promise<void> {
  await page.goto("/workbench");
  await expect(page.getByTestId("workbench-root")).toBeVisible();
  await expect(page.getByTestId("workbench-canvas")).toBeVisible();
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
  await expect(page.getByTestId("validation-summary")).toContainText(/\b0 errors?\b/i);
}

/** On narrow layouts the dock sits behind a tab. */
async function showSim(page: Page): Promise<void> {
  const tab = page.getByTestId("wb-tab-simulate");
  if (await tab.isVisible()) await tab.click();
  // Tablet layouts start with the dock collapsed (Phase 12 behavior).
  const toggle = page.locator(".wb-dock-toggle");
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(page.getByTestId("workbench-sim-panel")).toBeVisible();
}

async function showInspect(page: Page): Promise<void> {
  const tab = page.getByTestId("wb-tab-inspect");
  if (await tab.isVisible()) await tab.click();
}

async function flowTab(page: Page, id: string): Promise<void> {
  await showSim(page);
  await page.getByTestId(`wb-flow-tab-${id}`).click();
  await expect(page.getByTestId(`wb-flow-${id}`)).toBeVisible();
}

async function selectNode(page: Page, id: string): Promise<void> {
  await showInspect(page);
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

async function setNodeField(page: Page, nodeId: string, key: string, value: number): Promise<void> {
  await selectNode(page, nodeId);
  const field = page.getByTestId(`inspector-field-${key}`);
  await field.fill(String(value));
  await field.press("Enter");
  await selectNode(page, nodeId);
  await expect(page.getByTestId(`inspector-field-${key}`)).toHaveValue(String(value));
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

async function fingerprint(page: Page): Promise<string> {
  await showSim(page);
  return ((await page.getByTestId("wb-fingerprint").textContent()) ?? "").trim();
}

/** Value of a labelled Stat (.wb-stat) inside a scope. */
function stat(scope: Locator, label: string): Locator {
  return scope.locator(".wb-stat").filter({ has: scope.page().locator(".wb-stat-label", { hasText: new RegExp(`^${label}$`) }) }).locator(".wb-stat-value");
}

async function statNumber(scope: Locator, label: string): Promise<number> {
  const text = ((await stat(scope, label).first().textContent()) ?? "").trim();
  const m = /-?[\d.]+/.exec(text);
  return m ? Number(m[0]) : Number.NaN;
}

async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

async function expectRunReady(page: Page): Promise<void> {
  await showSim(page);
  await expect(page.getByTestId("wb-flow-run-status")).toHaveAttribute("data-status", "complete");
}

test.describe("Phase 13 Workbench: advanced simulation and intelligence", () => {
  test.beforeEach(async ({ page }) => {
    page.setDefaultTimeout(15_000);
  });

  test("1 branching: fanout aggregator shows parallel branches, per-edge traffic and intelligence", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await openWorkbench(page);
    await loadTemplate(page, "fanout-aggregator");
    await expectRunReady(page);
    await expect(page.getByTestId("sim-blocked")).toHaveCount(0);

    // Traces: a request with several child spans under the BFF span.
    await flowTab(page, "traces");
    const rows = page.getByTestId(/^wb-trace-\d+$/);
    expect(await rows.count()).toBeGreaterThan(0);
    let found = false;
    const total = await rows.count();
    for (let i = 0; i < total && !found; i += 1) {
      await rows.nth(i).locator("button.wb-link").click();
      const detail = page.getByTestId("wb-trace-detail");
      await expect(detail).toBeVisible();
      const bffRow = detail.locator("tbody tr").filter({ has: page.locator("th", { hasText: /^\s*(└ )?BFF$/ }) }).first();
      if ((await bffRow.count()) === 0) continue;
      const bffPadding = await bffRow.locator("th").evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
      // Children are rendered with a deeper indent than the BFF row; count the rows following it.
      const paddings = await detail.locator("tbody tr th").evaluateAll((els) => els.map((e) => ({ text: e.textContent ?? "", pad: parseFloat(getComputedStyle(e).paddingLeft) })));
      const bffIndex = paddings.findIndex((p) => /BFF$/.test(p.text.trim()));
      const children = paddings.slice(bffIndex + 1).filter((p) => p.pad === bffPadding + 14);
      if (children.length >= 3) {
        found = true;
        const names = children.map((c) => c.text.replace("└ ", "").trim());
        expect(names).toEqual(expect.arrayContaining(["Profile", "Orders"]));
      }
    }
    expect(found, "no sampled trace had >= 3 child spans directly under BFF").toBe(true);

    // Connections: every BFF outgoing edge carried traffic.
    await flowTab(page, "connections");
    for (const target of ["profile", "orders", "recs"]) {
      const row = page.getByTestId(`wb-edge-row-e-bff-${target}`);
      await expect(row).toBeVisible();
      const sent = Number(((await row.locator("td").nth(1).textContent()) ?? "").trim());
      expect(sent, `BFF -> ${target} sent`).toBeGreaterThan(0);
    }

    // Intelligence present.
    await flowTab(page, "intelligence");
    await expect(page.getByTestId("wb-intel-counts")).toBeVisible();
    await expect(page.getByTestId("wb-capacity-table")).toBeVisible();
    await expect(page.getByTestId("wb-critical-path")).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2 async: kafka pipeline shows broker, two groups, lag under stress, retries, and request latency excludes consumers", async ({ page }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    await openWorkbench(page);
    await loadTemplate(page, "kafka-pipeline");
    await expectRunReady(page);
    await flowTab(page, "messaging");

    const broker = page.getByTestId("wb-broker-broker");
    await expect(broker).toBeVisible();
    expect(await statNumber(broker.locator(".wb-detail-grid").first(), "Published")).toBeGreaterThan(0);
    const groups = broker.locator('[data-testid^="wb-group-"]');
    await expect(groups).toHaveCount(2);
    for (const edge of ["e-broker-indexer", "e-broker-analytics"]) {
      const g = page.getByTestId(`wb-group-${edge}`);
      await expect(g).toBeVisible();
      expect(await statNumber(g, "Acked"), `${edge} acked`).toBeGreaterThan(0);
      await expect(g.locator(".wb-stat-label", { hasText: /^Lag$/ })).toBeVisible();
      await expect(g.locator("th", { hasText: /^Lag$/ })).toBeVisible();
    }

    // Stress: a single consumer per group and heavy traffic builds a backlog.
    await setNodeField(page, "broker", "concurrency", 1);
    await flowTab(page, "overview");
    await setRange(page.getByTestId("sim-rps"), 300);
    await expect(page.getByTestId("sim-experiment-list")).toContainText("300");
    // Make the indexer fail often so retries and the dead-letter queue show up.
    await setNodeField(page, "indexer", "errorRatePct", 50);
    await flowTab(page, "messaging");
    const indexer = page.getByTestId("wb-group-e-broker-indexer");
    await expect(indexer).toBeVisible();
    expect(await statNumber(indexer, "Lag"), "indexer lag under stress").toBeGreaterThan(0);
    expect(await statNumber(indexer, "Retries"), "indexer retries with 50% errors").toBeGreaterThan(0);
    expect(await statNumber(page.getByTestId("wb-broker-broker"), "Dead-letter depth")).toBeGreaterThanOrEqual(0);
    const dead = await statNumber(indexer, "Dead-lettered");
    expect(dead).toBeGreaterThan(0);

    // The client-observed p95 is the publish round trip only, far below consumer publish-to-ack.
    const e2e = await statNumber(indexer, "Publish to ack p95");
    await flowTab(page, "overview");
    // Overview stats are "live at the playhead"; seek to the end so the trailing window has data.
    await setRange(page.getByRole("slider", { name: "Scrub simulated time" }), 1_000_000);
    const clientP95 = await statNumber(page.getByTestId("wb-overview-stats"), "p95");
    expect(clientP95, "client p95").toBeGreaterThan(0);
    expect(e2e, `consumer publish->ack p95 (${e2e}) must exceed client p95 (${clientP95})`).toBeGreaterThan(clientP95 * 2);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("3 components: CQRS shows independent cache, read/write split, replication staleness and finding navigation", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await openWorkbench(page);
    await loadTemplate(page, "read-replica-cqrs");
    await expectRunReady(page);
    await flowTab(page, "components");

    await page.getByTestId("wb-component-expand-read-cache").click();
    const cacheDetails = page.getByTestId("wb-component-details-read-cache");
    await expect(cacheDetails).toBeVisible();
    await expect(cacheDetails.locator(".wb-stat-label", { hasText: /^Hit rate$/ })).toBeVisible();
    const hit = ((await stat(cacheDetails, "Hit rate").first().textContent()) ?? "").trim();
    expect(hit).toMatch(/%$/);

    await page.getByTestId("wb-component-expand-primary").click();
    const primary = page.getByTestId("wb-component-details-primary");
    await expect(primary.locator(".wb-stat-label", { hasText: /^Reads$/ })).toBeVisible();
    await expect(primary.locator(".wb-stat-label", { hasText: /^Writes$/ })).toBeVisible();
    expect(await statNumber(primary, "Writes")).toBeGreaterThan(0);

    await page.getByTestId("wb-component-expand-replicas").click();
    const replicaDetails = page.getByTestId("wb-component-details-replicas");
    await expect(replicaDetails).toBeVisible();
    const repl = page.getByTestId("wb-replication-replicas");
    await expect(repl).toBeVisible();
    await expect(repl.locator(".wb-stat-label", { hasText: /^Stale reads$/ })).toBeVisible();
    const stale = ((await stat(repl, "Stale reads").first().textContent()) ?? "").trim();
    expect(stale).toMatch(/%$|n\/a/);
    expect(await replicaDetails.locator('[data-testid^="wb-pool-replicas-"]').count()).toBeGreaterThanOrEqual(3);

    // Intelligence: at least one finding with evidence; "Show component" selects it.
    await flowTab(page, "intelligence");
    const findings = page.locator('[data-testid^="wb-finding-"]:not([data-testid^="wb-finding-goto-"]):not([data-testid^="wb-finding-reco-"])');
    expect(await findings.count(), "expected at least one finding").toBeGreaterThan(0);
    const first = findings.first();
    await first.locator("summary").click();
    await expect(first.locator("table tbody tr").first()).toBeVisible();
    const goto = first.locator('[data-testid^="wb-finding-goto-"]');
    await expect(goto).toBeVisible();
    await goto.click();
    await showInspect(page);
    await expect(page.getByTestId("workbench-inspector")).toBeVisible();
    await expect(page.locator('[data-testid^="wb-node-"][data-selected="true"]').first()).toBeVisible();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("4 optimization: baseline vs scaled variant is fair and shows an improvement", async ({ page }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    await openWorkbench(page);
    await loadTemplate(page, "three-tier");
    await expectRunReady(page);
    await setRange(page.getByTestId("sim-rps"), 400);
    await expect(page.getByTestId("sim-experiment-list")).toContainText("400");
    const seedBefore = await page.getByTestId("sim-seed").inputValue();

    // Baseline: an under-provisioned service layer so 400 req/s saturates it.
    await setNodeField(page, "service", "instances", 1);
    await setNodeField(page, "service", "concurrency", 8);

    await flowTab(page, "compare");
    await expect(page.getByTestId("wb-compare-empty")).toBeVisible();
    await page.getByTestId("wb-compare-set-baseline").click();
    await expect(page.getByTestId("wb-compare-baseline-info")).toBeVisible();

    // Scale the service layer.
    await selectNode(page, "service");
    const instances = page.getByTestId("inspector-field-instances");
    const conc = page.getByTestId("inspector-field-concurrency");
    if (await instances.count()) {
      await instances.fill("8");
      await instances.press("Enter");
    }
    await conc.fill("64");
    await conc.press("Enter");

    await flowTab(page, "compare");
    await expect(page.getByTestId("wb-compare-fairness")).toHaveAttribute("data-fair", "true");
    const headline = page.getByTestId("wb-compare-headline");
    await expect(headline).toBeVisible();
    const improved = page.locator(
      '[data-testid="wb-compare-row-p95"][data-verdict="improved"], [data-testid="wb-compare-row-throughput"][data-verdict="improved"], [data-testid^="wb-compare-row-"][data-verdict="improved"]'
    );
    expect(await improved.count(), "no architecture metric row improved").toBeGreaterThan(0);
    await expect(headline).toContainText(/\S/);
    await flowTab(page, "overview");
    expect(await page.getByTestId("sim-seed").inputValue()).toBe(seedBefore);
    await flowTab(page, "compare");
    // The headline names what changed (the scaled component or a metric).
    const headlineText = ((await headline.textContent()) ?? "").toLowerCase();
    expect(headlineText).toMatch(/service|p95|throughput|latency|error|improv/);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("5 reproducibility: save, reload, reopen reproduces the fingerprint; export/import; invalid import", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    const name = `QA experiment ${Date.now().toString(36)}`;
    await openWorkbench(page);
    await loadTemplate(page, "fanout-aggregator");
    await expectRunReady(page);
    const savedFingerprint = await fingerprint(page);
    expect(savedFingerprint).not.toBe("");

    await flowTab(page, "experiments");
    await page.getByTestId("wb-experiment-name").fill(name);
    await page.getByTestId("wb-experiment-notes").fill("qa notes");
    await page.getByTestId("wb-experiment-save").click();
    await expect(page.getByTestId("wb-experiment-status")).toContainText(/saved/i);
    const item = page.locator('[data-testid^="wb-experiment-item-"]').filter({ hasText: name });
    await expect(item).toHaveCount(1);

    // Export the current setup.
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("wb-experiment-export").click()]);
    const exportPath = testInfo.outputPath("experiment.json");
    await download.saveAs(exportPath);
    const exported = JSON.parse(fs.readFileSync(exportPath, "utf8"));
    expect(exported.schemaVersion).toBe(1);
    expect(exported.name).toBe(name);

    await page.reload();
    await expect(page.getByTestId("workbench-root")).toBeVisible();
    await flowTab(page, "experiments").catch(async () => {
      // With no architecture the dock may be absent; load a template so the dock exists.
      await loadTemplate(page, "three-tier");
      await flowTab(page, "experiments");
    });
    const reopened = page.locator('[data-testid^="wb-experiment-item-"]').filter({ hasText: name });
    await expect(reopened).toHaveCount(1);
    const openBtn = reopened.locator('[data-testid^="wb-experiment-open-"]');
    await openBtn.click();
    const verdict = page.getByTestId("wb-replay-verdict");
    const confirm = page.getByTestId("wb-experiment-confirm-discard");
    await expect(verdict.or(confirm)).toBeVisible();
    if (await confirm.isVisible()) await confirm.click();
    await expect(verdict).toHaveAttribute("data-verdict", "reproduced");
    expect(await fingerprint(page)).toBe(savedFingerprint);

    // Re-import the exported JSON.
    await flowTab(page, "experiments");
    await page.getByTestId("wb-experiment-import-input").setInputFiles(exportPath);
    await expect(page.getByTestId("wb-experiment-import-error")).toHaveCount(0);
    const confirm2 = page.getByTestId("wb-experiment-confirm-discard");
    await page.waitForTimeout(300);
    if (await confirm2.isVisible()) await confirm2.click();
    await expect(page.getByTestId("wb-replay-verdict")).toHaveAttribute("data-verdict", "reproduced");

    // Invalid import.
    const bad = testInfo.outputPath("bad-experiment.json");
    fs.writeFileSync(bad, JSON.stringify({ ...exported, schemaVersion: 2 }));
    await page.getByTestId("wb-experiment-import-input").setInputFiles(bad);
    await expect(page.getByTestId("wb-experiment-import-error")).toBeVisible();

    // Cleanup: delete the saved experiment.
    await reopened.locator('[data-testid^="wb-experiment-delete-"]').click();
    await page.getByTestId("wb-experiment-confirm-delete").click();
    await expect(page.locator('[data-testid^="wb-experiment-item-"]').filter({ hasText: name })).toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("dock tabs support keyboard navigation", async ({ page }) => {
    await openWorkbench(page);
    await loadTemplate(page, "three-tier");
    await showSim(page);
    const overview = page.getByTestId("wb-flow-tab-overview");
    await overview.focus();
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    const components = page.getByTestId("wb-flow-tab-components");
    await expect(components).toHaveAttribute("aria-selected", "true");
    await expect(components).toBeFocused();
    await expect(page.getByTestId("wb-flow-components")).toBeVisible();
    await page.keyboard.press("End");
    await expect(page.getByTestId("wb-flow-tab-experiments")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("wb-flow-tab-compare")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(overview).toHaveAttribute("aria-selected", "true");
  });

  test("routing policy and edge condition edits re-run the simulation", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    await openWorkbench(page);
    await loadTemplate(page, "fanout-aggregator");
    await expectRunReady(page);
    const fp0 = await fingerprint(page);

    await selectNode(page, "bff");
    const routing = page.getByTestId("inspector-routing");
    await expect(routing).toBeVisible();
    await routing.selectOption("sequential");
    await expect.poll(() => fingerprint(page)).not.toBe(fp0);
    const fp1 = await fingerprint(page);

    // Edge condition: select the edge through the Connections table.
    await flowTab(page, "connections");
    await page.getByTestId("wb-edge-row-e-bff-orders").click();
    await showInspect(page);
    const condition = page.getByTestId("inspector-edge-condition");
    await expect(condition).toBeVisible();
    await condition.selectOption("write");
    await expect.poll(() => fingerprint(page)).not.toBe(fp1);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("edge condition on the CQRS template changes the read path", async ({ page }) => {
    await openWorkbench(page);
    await loadTemplate(page, "read-replica-cqrs");
    await expectRunReady(page);
    const fp0 = await fingerprint(page);
    await flowTab(page, "connections");
    await page.getByTestId("wb-edge-row-e-service-primary").click();
    await showInspect(page);
    await page.getByTestId("inspector-edge-condition").selectOption("always");
    await expect.poll(() => fingerprint(page)).not.toBe(fp0);
  });

  test("no WebGL canvas on /workbench with the Phase 13 dock", async ({ page }) => {
    await openWorkbench(page);
    await loadTemplate(page, "kafka-pipeline");
    await flowTab(page, "intelligence");
    expect(await page.locator("canvas").count()).toBe(0);
    await expect(page.locator(".react-flow__renderer")).toHaveCount(1);
  });

  const SIZES = [
    [1440, 900],
    [1024, 800],
    [768, 1024],
    [390, 844],
    [360, 780],
  ] as const;
  for (const [w, h] of SIZES) {
    test(`responsive ${w}x${h}: Intelligence and Compare tabs`, async ({ page }) => {
      test.setTimeout(120_000);
      const errors = trackErrors(page);
      await page.setViewportSize({ width: w, height: h });
      await openWorkbench(page);
      await loadTemplate(page, "fanout-aggregator");
      await expectRunReady(page);

      await flowTab(page, "intelligence");
      const firstFinding = page.locator('[data-testid^="wb-finding-"]:not([data-testid^="wb-finding-goto-"]):not([data-testid^="wb-finding-reco-"])').first();
      if (await firstFinding.count()) await firstFinding.locator("summary").click();
      await page.getByTestId("workbench-sim-panel").scrollIntoViewIfNeeded();
      expect(await overflow(page), `overflow on intelligence at ${w}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, `workbench13-${w}-intelligence.png`) });
      await page.getByTestId("workbench-sim-panel").screenshot({ path: path.join(SHOTS, `workbench13-${w}-intelligence-dock.png`) });

      await flowTab(page, "compare");
      await page.getByTestId("wb-compare-set-baseline").click();
      await selectNode(page, "bff");
      await page.getByTestId("inspector-routing").selectOption("sequential");
      await flowTab(page, "compare");
      await expect(page.getByTestId("wb-compare-fairness")).toBeVisible();
      await page.getByTestId("workbench-sim-panel").scrollIntoViewIfNeeded();
      expect(await overflow(page), `overflow on compare at ${w}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, `workbench13-${w}-compare.png`) });
      await page.getByTestId("workbench-sim-panel").screenshot({ path: path.join(SHOTS, `workbench13-${w}-compare-dock.png`) });

      for (const tab of ["messaging", "traces", "components"]) {
        await flowTab(page, tab);
        expect(await overflow(page), `overflow on ${tab} at ${w}`).toBeLessThanOrEqual(1);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  }
});
