import { expect, test, type Page } from "@playwright/test";

const LESSON_URL = "/learn/path-system-design-fundamentals/course-sdf-core/lesson-sdf-storage-partitioning";

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

interface DocNode { id: string; kind: string; label: string; position: { x: number; y: number }; config: Record<string, number> }
interface DocEdge { id: string; source: string; target: string; latencyMs: number; condition?: string }
interface Doc { nodes: DocNode[]; edges: DocEdge[]; [key: string]: unknown }

/** Mirrors REFERENCE_BUILDERS["read-replicas"] (tests/unit/helpers/phase14References.ts) on plain JSON. */
function buildReadReplicasReference(starter: Doc): Doc {
  const edges = starter.edges.filter((e) => !(e.source === "service" && e.target === "db"));
  const replicas: DocNode = {
    id: "read-replicas",
    kind: "ReplicaSet",
    label: "Read replicas",
    position: { x: 600, y: 320 },
    config: { instances: 3, concurrency: 8, processingMs: 22, queueCapacity: 256, replicationLagMs: 50 },
  };
  return {
    ...starter,
    nodes: [...starter.nodes, replicas],
    edges: [
      ...edges,
      { id: "edge-service-db-write", source: "service", target: "db", latencyMs: 4, condition: "write" },
      { id: "edge-service-replicas-read", source: "service", target: "read-replicas", latencyMs: 4, condition: "read" },
      { id: "edge-db-replicas", source: "db", target: "read-replicas", latencyMs: 4 },
    ],
  };
}

async function showInspect(page: Page): Promise<void> {
  const tab = page.getByTestId("wb-tab-inspect");
  if (await tab.isVisible()) await tab.click();
}

async function showChallenge(page: Page): Promise<void> {
  const tab = page.getByTestId("wb-tab-challenge");
  if (await tab.isVisible()) await tab.click();
  const toggle = page.getByTestId("wb-challenge-toggle");
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(page.getByTestId("wb-challenge-panel")).toBeVisible();
}

async function showSim(page: Page): Promise<void> {
  const tab = page.getByTestId("wb-tab-simulate");
  if (await tab.isVisible()) await tab.click();
  const toggle = page.locator(".wb-dock-toggle");
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await expect(page.getByTestId("workbench-sim-panel")).toBeVisible();
}

async function submit(page: Page): Promise<void> {
  await showChallenge(page);
  await page.getByTestId("wb-challenge-submit").click();
  await expect(page.getByTestId("wb-challenge-result")).toHaveAttribute("data-source", "saved", { timeout: 30_000 });
  await expect(page.getByTestId("wb-challenge-score")).toBeVisible();
}

test.describe("Phase 14: lesson -> challenge -> workbench -> assessment -> retry -> progress", () => {
  test.beforeEach(async ({ page }) => {
    page.setDefaultTimeout(20_000);
  });

  test("full learner journey", async ({ page }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);

    // Lesson page links to a related challenge.
    await page.goto(LESSON_URL);
    const block = page.getByTestId("lesson-practice-block");
    await expect(block).toBeVisible();
    const link = block.locator('a[data-testid^="lesson-challenge-link-"]').first();
    await link.click();

    // Challenge detail.
    await expect(page.getByTestId("challenge-detail")).toBeVisible();
    const challengeId = (await page.getByTestId("challenge-detail").getAttribute("data-challenge-id")) ?? "";
    expect(challengeId).not.toBe("");
    await expect(page.getByTestId("challenge-criteria")).toBeVisible();
    const hintToggle = page.getByTestId("challenge-hint-toggle");
    if (await hintToggle.count()) {
      await expect(hintToggle).toHaveAttribute("aria-expanded", "false");
      await hintToggle.click();
      await expect(page.getByTestId("challenge-hints").locator("li")).toHaveCount(1);
    }
    await expect(page.getByTestId("challenge-attempts")).toBeVisible();

    // Start -> Workbench challenge mode with the starter loaded.
    await page.getByTestId("challenge-start").click();
    await expect(page).toHaveURL(new RegExp(`/workbench\\?challenge=${challengeId}`));
    await expect(page.getByTestId("workbench-root")).toBeVisible();
    await expect(page.getByTestId("workbench-canvas")).toBeVisible();
    await showChallenge(page);
    await expect(page.getByTestId("wb-challenge-panel")).toHaveAttribute("data-ready", "true");
    await expect(page.getByTestId("validation-summary")).toContainText(/\b0 errors?\b/i);

    // Simulate in the dock.
    await showSim(page);
    await expect(page.getByTestId("wb-flow-run-status")).toHaveAttribute("data-status", "complete");

    // Local preview is labelled as not saved.
    await showChallenge(page);
    await page.getByTestId("wb-challenge-check").click();
    await expect(page.getByTestId("wb-challenge-result")).toHaveAttribute("data-source", "preview", { timeout: 30_000 });
    await expect(page.getByTestId("wb-challenge-result")).toContainText(/not saved/i);

    // First submission: score and failed criteria are shown with evidence.
    await submit(page);
    const result = page.getByTestId("wb-challenge-result");
    await expect(result).toHaveAttribute("data-passed", /true|false/);
    const failed = result.locator('[data-testid^="wb-challenge-criterion-"][data-status="failed"]');
    expect(await failed.count()).toBeGreaterThan(0);
    await expect(failed.first()).toContainText(/Rule/);
    await expect(page.getByTestId("wb-challenge-retry")).toBeEnabled();

    // Select an affected component, change a field in the inspector.
    const componentButton = result.locator('[data-testid^="wb-challenge-component-"]').first();
    if (await componentButton.count()) {
      const nodeId = ((await componentButton.getAttribute("data-testid")) ?? "").replace("wb-challenge-component-", "");
      await componentButton.click();
      await showInspect(page);
      await expect(page.getByTestId(`wb-node-${nodeId}`)).toHaveAttribute("data-selected", "true");
      await expect(page.getByTestId("workbench-inspector")).toBeVisible();
      const field = page.locator('[data-testid^="inspector-field-"]').first();
      if (await field.count()) {
        const current = Number(await field.inputValue());
        await field.fill(String(Number.isFinite(current) && current > 0 ? current * 2 : 4));
        await field.press("Enter");
      }
    }

    // Retry clears the result but keeps the design; submit again.
    await showChallenge(page);
    await page.getByTestId("wb-challenge-retry").click();
    await expect(page.getByTestId("wb-challenge-result")).toHaveCount(0);
    await submit(page);
    await expect(page.getByTestId("wb-challenge-score")).toBeVisible();

    // Back on the challenge page: two attempts recorded.
    await page.goto(`/challenges/${challengeId}`);
    await expect(page.getByTestId("challenge-attempts").locator('tbody tr[data-testid^="challenge-attempt-"]')).toHaveCount(2);
    await expect(page.getByTestId("challenge-attempts").getByText("Open in Workbench").first()).toBeVisible();

    // Listing shows progress.
    await page.goto("/challenges");
    await expect(page.getByTestId("challenges-root")).toBeVisible();
    await expect(page.getByTestId(`challenge-card-${challengeId}`)).toBeVisible();
    await expect(page.getByTestId(`challenge-status-${challengeId}`)).not.toHaveAttribute("data-status", "not-started");
    await expect(page.getByTestId(`challenge-best-${challengeId}`)).toContainText(/Best score: \d+\/100/);

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("read-replicas: fail, then reference solution passes, reopened and completed", async ({ page }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);
    const id = "read-replicas";

    await page.goto(LESSON_URL);
    await page.getByTestId(`lesson-challenge-link-${id}`).click();
    await expect(page.getByTestId("challenge-detail")).toHaveAttribute("data-challenge-id", id);

    await page.getByTestId("challenge-start").click();
    await expect(page).toHaveURL(new RegExp(`/workbench\\?challenge=${id}`));
    await showChallenge(page);
    await expect(page.getByTestId("wb-challenge-panel")).toHaveAttribute("data-ready", "true");
    await expect(page.getByTestId("validation-summary")).toContainText(/\b0 errors?\b/i);

    await showSim(page);
    await expect(page.getByTestId("wb-flow-run-status")).toHaveAttribute("data-status", "complete");

    await submit(page);
    await expect(page.getByTestId("wb-challenge-result")).toHaveAttribute("data-passed", "false");

    // Fetch the submitted starter via the API (same cookies, same anonymous learner).
    const listRes = await page.request.get(`/api/challenges/${id}/attempts`);
    expect(listRes.ok()).toBe(true);
    const listed = (await listRes.json()) as { attempts: { attemptId: string }[] };
    expect(listed.attempts.length).toBeGreaterThan(0);
    const detailRes = await page.request.get(`/api/challenges/${id}/attempts/${listed.attempts[0]!.attemptId}`);
    expect(detailRes.ok()).toBe(true);
    const starter = ((await detailRes.json()) as { attempt: { document: Doc } }).attempt.document;

    const postRes = await page.request.post(`/api/challenges/${id}/attempts`, {
      data: { document: buildReadReplicasReference(starter) },
    });
    expect(postRes.ok(), await postRes.text()).toBe(true);
    const posted = (await postRes.json()) as { attempt: { attemptId: string; passed: boolean } };
    expect(posted.attempt.passed).toBe(true);

    await page.goto(`/workbench?challenge=${id}&attempt=${posted.attempt.attemptId}`);
    await showChallenge(page);
    await expect(page.getByTestId("wb-challenge-panel")).toHaveAttribute("data-ready", "true");
    const result = page.getByTestId("wb-challenge-result");
    await expect(result).toHaveAttribute("data-passed", "true");
    await expect(result.locator('[data-testid^="wb-challenge-criterion-"]').first()).toBeVisible();
    await expect(result.locator('[data-testid^="wb-challenge-criterion-"][data-status="failed"]')).toHaveCount(0);
    await showSim(page);
    await expect(page.getByTestId("wb-flow-run-status")).toHaveAttribute("data-status", "complete");

    await page.goto("/challenges");
    await expect(page.getByTestId(`challenge-status-${id}`)).toHaveAttribute("data-status", "completed");

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("unknown challenge is a 404; workbench without challenge has no panel", async ({ page }) => {
    const response = await page.goto("/challenges/does-not-exist");
    expect(response?.status()).toBe(404);
    await page.goto("/workbench");
    await expect(page.getByTestId("workbench-root")).toBeVisible();
    await expect(page.getByTestId("wb-challenge-panel")).toHaveCount(0);
    await expect(page.getByTestId("wb-tab-challenge")).toHaveCount(0);
  });

  test("mobile smoke: Challenge tab is reachable", async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/workbench?challenge=api-caching");
    await expect(page.getByTestId("workbench-root")).toBeVisible();
    await page.getByTestId("wb-tab-challenge").click();
    await expect(page.getByTestId("wb-challenge-panel")).toBeVisible();
    await expect(page.getByTestId("wb-challenge-submit")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
