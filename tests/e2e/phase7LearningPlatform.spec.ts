import * as zlib from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";

interface PngSampleMetrics {
  readonly width: number;
  readonly height: number;
  readonly sampledPixels: number;
  readonly uniqueQuantizedColors: number;
  readonly nonBackgroundPixels: number;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit RGB/RGBA PNG screenshot buffer and samples the central
 * 60% viewport region to verify real non-blank WebGL output.
 */
function analyzePngCenterPixels(pngBuffer: Buffer): PngSampleMetrics {
  const signature = pngBuffer.subarray(0, 8);
  expect(
    signature.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ).toBe(true);

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (type === "IHDR") {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      bitDepth = pngBuffer[dataStart + 8] ?? 0;
      colorType = pngBuffer[dataStart + 9] ?? 0;
    } else if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(bitDepth).toBe(8);
  expect([2, 6]).toContain(colorType);

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const reconstructed = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filterOffset = y * (stride + 1);
    const filterType = inflated[filterOffset] ?? 0;
    const rowStart = y * stride;
    const prevRowStart = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const raw = inflated[filterOffset + 1 + x] ?? 0;
      const a = x >= bpp ? (reconstructed[rowStart + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (reconstructed[prevRowStart + x] ?? 0) : 0;
      const c =
        x >= bpp && y > 0 ? (reconstructed[prevRowStart + x - bpp] ?? 0) : 0;

      let value = raw;
      if (filterType === 1) {
        value = (raw + a) & 0xff;
      } else if (filterType === 2) {
        value = (raw + b) & 0xff;
      } else if (filterType === 3) {
        value = (raw + ((a + b) >> 1)) & 0xff;
      } else if (filterType === 4) {
        value = (raw + paethPredictor(a, b, c)) & 0xff;
      }
      reconstructed[rowStart + x] = value;
    }
  }

  const xMin = Math.floor(width * 0.2);
  const xMax = Math.floor(width * 0.8);
  const yMin = Math.floor(height * 0.2);
  const yMax = Math.floor(height * 0.8);

  const bgR = reconstructed[0] ?? 255;
  const bgG = reconstructed[1] ?? 255;
  const bgB = reconstructed[2] ?? 255;

  const uniqueColors = new Set<number>();
  let sampledPixels = 0;
  let nonBackgroundPixels = 0;

  for (let y = yMin; y < yMax; y += 3) {
    for (let x = xMin; x < xMax; x += 3) {
      const idx = y * stride + x * bpp;
      const r = reconstructed[idx] ?? 0;
      const g = reconstructed[idx + 1] ?? 0;
      const b = reconstructed[idx + 2] ?? 0;

      sampledPixels += 1;
      const quantized = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      uniqueColors.add(quantized);

      const bgDist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      if (bgDist > 18) {
        nonBackgroundPixels += 1;
      }
    }
  }

  return {
    width,
    height,
    sampledPixels,
    uniqueQuantizedColors: uniqueColors.size,
    nonBackgroundPixels,
  };
}

async function assertNonBlankWebglCanvas(canvas: Locator) {
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(200);
  expect(box!.height).toBeGreaterThan(200);

  const png = await canvas.screenshot();
  const metrics = analyzePngCenterPixels(png);
  expect(metrics.sampledPixels).toBeGreaterThan(100);
  expect(metrics.uniqueQuantizedColors).toBeGreaterThanOrEqual(6);
  expect(metrics.nonBackgroundPixels).toBeGreaterThan(40);
}

async function assertZeroHorizontalOverflow(page: Page, contextLabel: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    dims.scrollWidth,
    `Horizontal overflow detected for ${contextLabel}: scrollWidth=${dims.scrollWidth}, clientWidth=${dims.clientWidth}`
  ).toBeLessThanOrEqual(dims.clientWidth);
}

function attachConsoleAndErrorCollectors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe("ArchVerse Phase 7 Learning Platform, Persistence & Auth E2E", () => {
  test("verifies empty dashboard, path discovery/enrollment/locks, Phase 5+6 3D resume, assessment anti-spoiler/retry/completion, and account session isolation", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = attachConsoleAndErrorCollectors(page);
    const uniqueEmail = `phase7-qa-${Date.now()}-${Math.floor(Math.random() * 10_000)}@archverse.test`;
    const initialDisplayName = "Phase7 QA Learner";
    const updatedDisplayName = "Updated QA Architect";
    const password = "ArchVerse#2026";

    await page.setViewportSize({ width: 1280, height: 800 });

    // -------------------------------------------------------------------------
    // 1. Empty Dashboard & Learning Path Discovery + Enrollment + Prerequisites
    // -------------------------------------------------------------------------
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-empty-state")).toBeVisible();
    await expect(page.getByText("Guest Session").first()).toBeVisible();

    const metricList = page.locator("dl");
    await expect(metricList).toContainText("Enrolled Paths0");
    await expect(metricList).toContainText("Completed Lessons0 /");
    await expect(metricList).toContainText("Assessments Passed0(0 attempts)");
    await expect(metricList).toContainText("Avg Assessment—");
    await expect(metricList).toContainText("Curriculum Progress0%");

    // Navigate to /learn via dashboard CTA
    await page.getByRole("link", { name: "Browse Learning Paths →" }).click();
    await expect(page).toHaveURL(/\/learn$/);
    await expect(
      page.getByText("Loading learning paths and progress...")
    ).toHaveCount(0);

    // Verify all 5 learning paths render cleanly
    const expectedPathIds = [
      "path-distributed-systems",
      "path-system-design-fundamentals",
      "path-backend-microservices",
      "path-scalability-reliability",
      "path-advanced-system-design",
    ] as const;

    for (const pathId of expectedPathIds) {
      await expect(page.getByTestId(`path-card-${pathId}`)).toBeVisible();
    }

    // Verify locked prerequisite badge on path-advanced-system-design
    const advancedCard = page.getByTestId(
      "path-card-path-advanced-system-design"
    );
    await expect(advancedCard).toContainText("Locked");
    await expect(advancedCard).toContainText(
      "Requires: Distributed Systems Fundamentals"
    );
    await expect(advancedCard).toContainText(
      "Complete prerequisite learning path(s): Distributed Systems Fundamentals."
    );

    // Verify Free Exploration links (/, /lesson) remain accessible
    await expect(
      page.getByTestId("platform-top-nav").locator('a[href="/"]').first()
    ).toBeVisible();
    await expect(
      page.getByTestId("platform-top-nav").locator('a[href="/lesson"]')
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "3D Workbench" })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Interactive Lesson" }).first()
    ).toBeVisible();

    await page.screenshot({
      path: "playwright-report/phase7-learn-desktop.png",
      fullPage: true,
    });

    // Open Distributed Systems Fundamentals & Enroll
    await page
      .getByTestId("path-card-path-distributed-systems")
      .getByRole("link", { name: "Distributed Systems Fundamentals" })
      .click();
    await expect(page).toHaveURL(/\/learn\/path-distributed-systems$/);

    const enrollResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/learning/enroll") &&
        res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Enroll in Path" }).click();
    const enrollResponse = await enrollResponsePromise;
    expect(enrollResponse.status()).toBe(200);
    await expect(page.getByText("Enrolled", { exact: true })).toBeVisible();

    // Open course-ds-request-lifecycle -> lesson-ds-request-journey
    await page
      .getByTestId("course-card-course-ds-request-lifecycle")
      .getByRole("link", { name: "Open Course →" })
      .click();
    await expect(page).toHaveURL(
      /\/learn\/path-distributed-systems\/course-ds-request-lifecycle$/
    );

    await page
      .getByTestId("lesson-row-lesson-ds-request-journey")
      .getByRole("link", { name: "Open Lesson →" })
      .click();
    await expect(page).toHaveURL(
      /\/learn\/path-distributed-systems\/course-ds-request-lifecycle\/lesson-ds-request-journey$/
    );

    // -------------------------------------------------------------------------
    // 2. Integrated Phase 5 + Phase 6 Interactive Lesson -> Reload Resume -> LLD
    // -------------------------------------------------------------------------
    await page
      .getByRole("link", { name: /Launch Interactive 3D Lesson/i })
      .click();
    await expect(page).toHaveURL(/\/lesson\?curriculumLessonId=lesson-ds-request-journey/);

    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready", {
      timeout: 20_000,
    });
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );

    // Verify non-blank canvas and WebGL draw-call budget <= 416
    await assertNonBlankWebglCanvas(viewportMount.locator("canvas"));
    const hldStats = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            getRenderStats: () => { calls: number; triangles: number; fps: number };
          };
        }
      ).__archverseEngine;
      return eng?.getRenderStats();
    });
    expect(hldStats).toBeDefined();
    expect(hldStats!.calls).toBeGreaterThan(0);
    expect(hldStats!.calls).toBeLessThanOrEqual(416);

    // Step forward to Chapter 2 (DNS Resolution) and answer knowledge check
    await page.getByRole("button", { name: "Next Lesson Step" }).click();
    await expect(page.getByTestId("lesson-step-badge")).toHaveText(
      "STEP 02 / 22"
    );

    await page.getByRole("button", { name: "Next Lesson Step" }).click();
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 02 / 11"
    );

    const quizCard = page.getByTestId("lesson-knowledge-check");
    await expect(quizCard).toBeVisible();

    const phase5QuizSync = page.waitForResponse(
      (res) =>
        res.url().includes(
          "/api/learning/assessments/assess-lesson-request-journey-ch-02-dns-resolution/submit"
        ) &&
        res.request().method() === "POST" &&
        res.status() === 200
    );
    const phase5ProgressSync = page.waitForResponse(
      (res) =>
        res.url().includes("/api/learning/progress") &&
        res.request().method() === "POST" &&
        res.status() === 200
    );
    await quizCard.locator('[data-option-id="b"]').click();
    await expect(page.getByTestId("knowledge-check-feedback")).toBeVisible();
    await expect(page.getByTestId("lesson-completion-progress")).toContainText(
      "2 / 11 chapters"
    );
    await Promise.all([phase5QuizSync, phase5ProgressSync]);

    // Select api-gateway -> Explore LLD: API Gateway Internals
    await page
      .getByLabel("Select Component or Connection")
      .selectOption("primitive:api-gateway");
    const drilldownBtn = page.getByTestId("lld-drilldown-button");
    await expect(drilldownBtn).toBeVisible();
    await expect(drilldownBtn).toContainText("Explore LLD: API Gateway Internals");

    const lldVisitSync = page.waitForResponse(
      (res) =>
        res.url().includes("/api/learning/progress") &&
        res.request().method() === "POST" &&
        res.status() === 200
    );
    await drilldownBtn.click();
    await lldVisitSync;

    await expect(viewportMount).toHaveAttribute(
      "data-rendered-scene",
      "lld-scene-lld-api-gateway"
    );
    await expect(page.getByTestId("lld-mode-badge")).toHaveText("LLD");

    const lldStats = await page.evaluate(() => {
      const eng = (
        window as unknown as {
          __archverseEngine?: {
            getRenderStats: () => { calls: number; triangles: number; fps: number };
          };
        }
      ).__archverseEngine;
      return eng?.getRenderStats();
    });
    expect(lldStats).toBeDefined();
    expect(lldStats!.calls).toBeGreaterThan(0);
    expect(lldStats!.calls).toBeLessThanOrEqual(416);

    // Return to HLD
    await page.getByTestId("lld-return-hld-button").click();
    await expect(viewportMount).toHaveAttribute(
      "data-active-scene",
      "lesson-request-journey"
    );

    // Return to curriculum lesson page and reload to verify SQLite persistence
    await page.goto(
      "/learn/path-distributed-systems/course-ds-request-lifecycle/lesson-ds-request-journey"
    );
    await page.reload();

    await expect(page.getByText("In Progress").first()).toBeVisible();
    await expect(page.getByText("2 / 11 chapters")).toBeVisible();
    await expect(page.getByText("1 / 7 assessments passed")).toBeVisible();
    await expect(
      page.getByTestId("curriculum-chapter-ch-01-user-request")
    ).toContainText("Chapter Reviewed ✓");
    await expect(
      page.getByTestId("curriculum-chapter-ch-02-dns-resolution")
    ).toContainText("Chapter Reviewed ✓");
    await expect(
      page.getByRole("link", { name: /Resume Interactive 3D Lesson/i })
    ).toBeVisible();

    // -------------------------------------------------------------------------
    // 3. Assessment Anti-Spoiler, Submission, Scoring, Retry & Lesson Completion
    // -------------------------------------------------------------------------
    const assessmentGetRes = await page.request.get(
      "/api/learning/assessments/assess-ds-request-lifecycle-synthesis"
    );
    expect(assessmentGetRes.status()).toBe(200);
    const assessmentPayload = (await assessmentGetRes.json()) as {
      assessment: {
        id: string;
        questions: Array<
          Record<string, unknown> & {
            options: Array<Record<string, unknown>>;
          }
        >;
      };
    };
    expect(assessmentPayload.assessment.id).toBe(
      "assess-ds-request-lifecycle-synthesis"
    );
    expect(assessmentPayload.assessment.questions.length).toBe(3);
    for (const q of assessmentPayload.assessment.questions) {
      expect("correctOptionIds" in q).toBe(false);
      expect("explanation" in q).toBe(false);
      for (const opt of q.options) {
        expect("feedback" in opt).toBe(false);
        expect("isCorrect" in opt).toBe(false);
      }
    }

    await page.goto(
      "/learn/path-distributed-systems/course-ds-request-lifecycle/lesson-ds-lifecycle-synthesis"
    );

    const runner = page.getByTestId(
      "assessment-runner-assess-ds-request-lifecycle-synthesis"
    );
    await expect(runner).toBeVisible();

    // First attempt: intentionally incorrect to verify grading + explanation + retry
    await runner
      .locator('input[name="question-q-ds-synth-1"][value="opt-gateway"]')
      .check();
    await runner
      .locator('input[name="question-q-ds-synth-2"][value="opt-false"]')
      .check();
    await runner
      .locator('input[name="question-q-ds-synth-3"][value="opt-dns"]')
      .check();

    const firstSubmitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(
          "/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit"
        ) &&
        res.request().method() === "POST" &&
        res.status() === 200
    );
    await runner.getByRole("button", { name: "Submit Assessment" }).click();
    await firstSubmitPromise;

    const resultBanner = page.getByTestId(
      "assessment-result-assess-ds-request-lifecycle-synthesis"
    );
    await expect(resultBanner).toContainText("NEEDS REVIEW");
    await expect(resultBanner).toContainText("0%");
    await expect(resultBanner).toContainText("(0 / 4 pts)");
    await expect(runner.locator('[aria-live="polite"]')).toContainText(
      "Score 0% (0 of 4 points). Needs review."
    );
    await expect(runner).toContainText(
      "DNS, edge/gateway ingress, and synchronous upstream queries block the HTTP response"
    );

    // Retry with correct answers
    await runner.getByRole("button", { name: "Retry Assessment" }).click();
    await expect(runner.locator('[aria-live="polite"]')).toContainText(
      "Assessment reset for a new attempt."
    );

    await runner
      .locator('input[name="question-q-ds-synth-1"][value="opt-broker"]')
      .check();
    await runner
      .locator('input[name="question-q-ds-synth-1"][value="opt-worker"]')
      .check();
    await runner
      .locator('input[name="question-q-ds-synth-2"][value="opt-true"]')
      .check();
    await runner
      .locator('input[name="question-q-ds-synth-3"][value="opt-queue"]')
      .check();

    const secondSubmitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(
          "/api/learning/assessments/assess-ds-request-lifecycle-synthesis/submit"
        ) &&
        res.request().method() === "POST" &&
        res.status() === 200
    );
    await runner.getByRole("button", { name: "Submit Assessment" }).click();
    await secondSubmitPromise;

    await expect(resultBanner).toContainText("PASSED");
    await expect(resultBanner).toContainText("100%");
    await expect(resultBanner).toContainText("(4 / 4 pts)");
    await expect(runner.locator('[aria-live="polite"]')).toContainText(
      "Assessment submitted. Score 100% (4 of 4 points). Passed."
    );
    await expect(
      runner.getByRole("button", { name: /Attempt History \(2\)/i })
    ).toBeVisible();

    // Mark both chapters reviewed to complete lesson-ds-lifecycle-synthesis
    for (const chId of [
      "ch-ds-sync-vs-async-review",
      "ch-ds-failure-attribution-review",
    ]) {
      const chSync = page.waitForResponse(
        (res) =>
          res.url().includes("/api/learning/progress") &&
          res.request().method() === "POST" &&
          res.status() === 200
      );
      await page
        .getByTestId(`curriculum-chapter-${chId}`)
        .getByRole("button", { name: "Mark Chapter Reviewed" })
        .click();
      await chSync;
    }

    await expect(
      page.getByText("2 / 2 chapters · 1 / 1 assessments passed")
    ).toBeVisible();
    await expect(page.getByText("Completed", { exact: true }).first()).toBeVisible();

    // Verify /dashboard displays real persisted enrollment, attempts, completion, and Continue Learning
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-empty-state")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-continue-learning")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Enrolled Learning Paths (1)" })
    ).toBeVisible();
    await expect(
      page.getByText("Distributed Systems Fundamentals").first()
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Completed Lessons (1)" })
    ).toBeVisible();
    await expect(page.getByText("100% (4/4)")).toBeVisible();

    const dashboardMetrics = page.locator("dl");
    await expect(dashboardMetrics).toContainText("Enrolled Paths1");
    await expect(dashboardMetrics).toContainText("Completed Lessons1 /");
    await expect(dashboardMetrics).toContainText("Assessments Passed2");

    await page.screenshot({
      path: "playwright-report/phase7-dashboard-desktop.png",
      fullPage: true,
    });

    // Reload /dashboard and verify all persisted data survives reload
    await page.reload();
    await expect(page.getByTestId("dashboard-continue-learning")).toBeVisible();
    await expect(page.locator("dl")).toContainText("Enrolled Paths1");
    await expect(page.locator("dl")).toContainText("Assessments Passed2");
    await expect(page.getByText("100% (4/4)")).toBeVisible();

    // -------------------------------------------------------------------------
    // 4. Real Account Registration, Auth Protection, Logout & Re-Login Isolation
    // -------------------------------------------------------------------------
    await page.goto("/register");
    await page.locator("#auth-display-name").fill(initialDisplayName);
    await page.locator("#auth-email").fill(uniqueEmail);
    await page.locator("#auth-password").fill(password);
    const keepProgressCheckbox = page.getByRole("checkbox", {
      name: /Keep my guest progress/i,
    });
    await expect(keepProgressCheckbox).toBeChecked();

    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText("Registered Learner")).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: `${initialDisplayName} — Progress Overview`,
      })
    ).toBeVisible();
    await expect(page.locator("dl")).toContainText("Enrolled Paths1");
    await expect(page.locator("dl")).toContainText("Assessments Passed2");

    // Verify /account shows Registered Session & allows display name update
    await page.goto("/account");
    await expect(page.getByTestId("account-session-type")).toHaveText(
      "Registered Session"
    );
    await expect(page.getByText(uniqueEmail)).toBeVisible();

    const patchProfilePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/auth/profile") &&
        res.request().method() === "PATCH"
    );
    await page.locator("#account-display-name").fill(updatedDisplayName);
    await page.getByRole("button", { name: "Save Name" }).click();
    const patchProfileRes = await patchProfilePromise;
    expect(patchProfileRes.status()).toBe(200);
    await expect(page.getByText("Display name updated.")).toBeVisible();

    await page.reload();
    await expect(page.locator("#account-display-name")).toHaveValue(
      updatedDisplayName
    );

    // Log out -> verify guest session & auth protection & isolated empty guest dashboard
    const logoutPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/auth/logout") &&
        res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Sign Out" }).click();
    const logoutRes = await logoutPromise;
    expect(logoutRes.status()).toBe(200);

    await expect(page.getByTestId("account-session-type")).toHaveText(
      "Guest / Anonymous Session"
    );

    // Auth protection check while unauthenticated
    const unauthProfileRes = await page.request.patch("/api/auth/profile", {
      data: { displayName: "Unauthorized Edit" },
    });
    expect(unauthProfileRes.status()).toBe(401);

    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-empty-state")).toBeVisible();
    await expect(page.locator("dl")).toContainText("Enrolled Paths0");
    await expect(page.locator("dl")).toContainText("Assessments Passed0(0 attempts)");

    // Log back in and verify ALL registered enrollments, scores, and resume progress return
    await page.goto("/login");
    await page.locator("#auth-email").fill(uniqueEmail);
    await page.locator("#auth-password").fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText("Registered Learner")).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: `${updatedDisplayName} — Progress Overview`,
      })
    ).toBeVisible();
    await expect(page.locator("dl")).toContainText("Enrolled Paths1");
    await expect(page.locator("dl")).toContainText("Completed Lessons1 /");
    await expect(page.locator("dl")).toContainText("Assessments Passed2");
    await expect(page.getByTestId("dashboard-continue-learning")).toBeVisible();
    await expect(page.getByText("100% (4/4)")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("verifies responsive viewports (1440/1280/768/390/360) with zero overflow, keyboard accessibility, and mobile screenshot", async ({
    page,
  }) => {
    const errors = attachConsoleAndErrorCollectors(page);

    const viewports = [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 360, height: 780 },
    ] as const;

    const routes = [
      "/learn",
      "/dashboard",
      "/learn/path-distributed-systems/course-ds-request-lifecycle/lesson-ds-request-journey",
      "/account",
    ] as const;

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const route of routes) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        await assertZeroHorizontalOverflow(
          page,
          `${route} @ ${vp.width}x${vp.height}`
        );
      }
    }

    // Capture mobile catalog screenshot at 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/learn");
    await expect(
      page.getByTestId("path-card-path-distributed-systems")
    ).toBeVisible();
    await page.screenshot({
      path: "playwright-report/phase7-learn-mobile.png",
      fullPage: true,
    });

    // Keyboard navigation & visible focus verification on desktop
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/learn");
    await expect(
      page.getByTestId("path-card-path-distributed-systems")
    ).toBeVisible();

    // Tab through top nav & filter controls and confirm real keyboard focus lands on interactive elements
    const focusedTags: string[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const active = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          text: (el.textContent ?? "").trim(),
          visible: rect.width > 0 && rect.height > 0,
        };
      });
      if (active && active.visible) {
        focusedTags.push(`${active.tag}:${active.text}`);
      }
    }
    expect(focusedTags.length).toBeGreaterThanOrEqual(8);

    // Focus Distributed Systems domain filter and activate via keyboard Space/Enter
    const dsFilterBtn = page.getByRole("button", {
      name: "Distributed Systems",
    });
    await dsFilterBtn.focus();
    await expect(dsFilterBtn).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dsFilterBtn).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("path-card-path-distributed-systems")
    ).toBeVisible();
    await expect(
      page.getByTestId("path-card-path-system-design-fundamentals")
    ).toHaveCount(0);

    // Reset filter via keyboard
    const allDomainsBtn = page.getByRole("button", { name: "All Domains" });
    await allDomainsBtn.focus();
    await expect(allDomainsBtn).toBeFocused();
    await page.keyboard.press("Space");
    await expect(allDomainsBtn).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("path-card-path-system-design-fundamentals")
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("preserves deep-linked ?chapter=, ?t=, and ?lld= on /lesson and hydrates across reloads and dashboard resume", async ({
    page,
  }) => {
    const errors = attachConsoleAndErrorCollectors(page);

    // 1. Direct LLD deep-link: /lesson?curriculumLessonId=...&lld=lld-api-gateway must NOT be wiped back to HLD t=0
    await page.goto(
      "/lesson?curriculumLessonId=lesson-ds-edge-gateway-lld&lld=lld-api-gateway"
    );
    const viewportMount = page.getByTestId("webgl-viewport-mount");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready", {
      timeout: 20_000,
    });
    await expect(
      page.getByRole("button", { name: "LLD", exact: true })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByText("API Gateway Internals").first()
    ).toBeVisible();

    // 2. Direct chapter + timestamp deep-link: /lesson?...&chapter=ch-02-dns-resolution&t=1800
    await page.goto(
      "/lesson?curriculumLessonId=lesson-ds-request-journey&chapter=ch-02-dns-resolution&t=1800"
    );
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("timeline-timestamp")).toContainText(/1\.8/);
    await expect(page.getByTestId("lesson-chapter-badge")).toHaveText(
      "CH 02 / 11"
    );

    // Save progress on /lesson by advancing/answering and reloading /lesson itself
    const progressSyncPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/learning/progress") &&
        res.request().method() === "POST" &&
        res.status() === 200
    );
    await page.getByRole("button", { name: "Next Lesson Step" }).click();
    await progressSyncPromise;

    await expect(page.getByTestId("timeline-timestamp")).not.toContainText(
      /^0\.0/
    );

    // Verify /dashboard Resume in 3D Workspace preserves position
    await page.goto("/dashboard");
    const resumeLink = page.getByRole("link", {
      name: "Resume in 3D Workspace →",
    });
    await expect(resumeLink).toBeVisible();
    await resumeLink.click();
    await expect(page).toHaveURL(/\/lesson\?/);
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("timeline-timestamp")).not.toContainText(
      /^0\.0/
    );

    // 3. Reloading /lesson hydrates persisted time even without query params
    await page.goto("/lesson");
    await expect(viewportMount).toHaveAttribute("data-engine-status", "ready", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("timeline-timestamp")).not.toContainText(
      /^0\.0/
    );

    expect(errors).toEqual([]);
  });
});
