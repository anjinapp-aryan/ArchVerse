import fs from "node:fs";
import path from "node:path";
import * as zlib from "node:zlib";
import { expect, test, type Page } from "@playwright/test";

const SCREENSHOT_DIR = path.resolve(
  process.cwd(),
  "test-results",
  "phase8-screenshots"
);
const REVIEWER_EMAIL = "studio-reviewer@archverse.local";
const REVIEWER_PASSWORD = "StudioReviewer#2026!";

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function assertNonBlankCanvasScreenshot(pngBuffer: Buffer): void {
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (type === "IHDR") {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      colorType = pngBuffer[dataStart + 9] ?? 6;
    } else if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);

  for (let row = 0; row < height; row++) {
    const filterType = raw[row * (stride + 1)] ?? 0;
    const rowStart = row * (stride + 1) + 1;
    const outStart = row * stride;

    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + i] ?? 0;
      const a = i >= bpp ? pixels[outStart + i - bpp]! : 0;
      const b = row > 0 ? pixels[outStart - stride + i]! : 0;
      const c =
        row > 0 && i >= bpp ? pixels[outStart - stride + i - bpp]! : 0;

      let val = x;
      if (filterType === 1) val = (x + a) & 0xff;
      else if (filterType === 2) val = (x + b) & 0xff;
      else if (filterType === 3) val = (x + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) val = (x + paethPredictor(a, b, c)) & 0xff;
      pixels[outStart + i] = val;
    }
  }

  let nonWhite = 0;
  const startY = Math.floor(height * 0.2);
  const endY = Math.floor(height * 0.8);
  const startX = Math.floor(width * 0.2);
  const endX = Math.floor(width * 0.8);

  for (let y = startY; y < endY; y += 4) {
    for (let x = startX; x < endX; x += 4) {
      const idx = (y * width + x) * bpp;
      const r = pixels[idx] ?? 255;
      const g = pixels[idx + 1] ?? 255;
      const b = pixels[idx + 2] ?? 255;
      if (r < 245 || g < 245 || b < 245) {
        nonWhite++;
      }
    }
  }

  expect(nonWhite).toBeGreaterThan(20);
}

function attachRuntimeGuards(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  return { consoleErrors, pageErrors };
}

async function ensureReviewerSignedIn(page: Page): Promise<void> {
  const probeLogin = await page.request.post("/api/auth/login", {
    headers: { origin: "http://127.0.0.1:3000" },
    data: { email: REVIEWER_EMAIL, password: REVIEWER_PASSWORD },
  });

  if (probeLogin.ok()) {
    await page.goto("/login");
    await page.locator("#auth-email").fill(REVIEWER_EMAIL);
    await page.locator("#auth-password").fill(REVIEWER_PASSWORD);
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    return;
  }

  await page.goto("/register");
  await page.locator("#auth-display-name").fill("Studio Reviewer");
  await page.locator("#auth-email").fill(REVIEWER_EMAIL);
  await page.locator("#auth-password").fill(REVIEWER_PASSWORD);
  await page.getByRole("button", { name: "Create Account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test.describe("Phase 8 — AI Content Factory & Studio E2E", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test("gates anonymous access on /studio and enforces role protection", async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    await page.goto("/studio");
    await expect(
      page.getByText(/Sign in to access the Content Studio/i)
    ).toBeVisible();
    await expect(page.getByTestId("studio-brief-form")).toHaveCount(0);
    expect(guards.consoleErrors).toHaveLength(0);
    expect(guards.pageErrors).toHaveLength(0);
  });

  test("end-to-end AI Content Studio generation, stage regeneration, 3D preview & LLD drill-down, publication into /learn, quiz submission, rollback & responsive audit", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const guards = attachRuntimeGuards(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await ensureReviewerSignedIn(page);

    // 1. Open Content Studio & verify responsive desktop layout
    await page.goto("/studio");
    await expect(
      page.getByRole("heading", { name: "Architecture Content Studio" })
    ).toBeVisible();

    const briefForm = page.getByTestId("studio-brief-form");
    const newBriefBtn = page.getByRole("button", { name: "+ New Brief" });
    await expect(briefForm.or(newBriefBtn)).toBeVisible();
    if ((await briefForm.count()) === 0) {
      await newBriefBtn.click();
    }
    await expect(briefForm).toBeVisible();

    const overflowDesktop = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(overflowDesktop).toBe(true);

    // 2. Apply Quick Topic Template + Run 11-Stage Mock Pipeline
    const runTag = String(Date.now()).slice(-5);
    const topicTitle = `Rate Limiting at Scale R${runTag}`;
    await briefForm.getByRole("button", { name: "Rate Limiting at Scale" }).click();
    await page.locator("#studio-brief-topic").fill(topicTitle);
    const autoRunCheckbox = briefForm.getByLabel(
      /Auto-run 11-stage pipeline on submit/i
    );
    if (!(await autoRunCheckbox.isChecked())) {
      await autoRunCheckbox.check();
    }

    await page
      .getByRole("button", { name: /Create & Run Pipeline/i })
      .click();

    await expect(
      page.getByText(/Inspecting Version v1/i)
    ).toBeVisible({ timeout: 25_000 });

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase8-studio-desktop.png"),
      fullPage: false,
    });

    // 3. Inspect Validation & Simulation tabs
    await page.locator("#studio-tab-validation").click();
    await expect(page.getByText(/Gate 4 · Simulation/i)).toBeVisible();

    await page.locator("#studio-tab-simulation").click();
    await expect(page.locator("#studio-tabpanel-simulation")).toBeVisible();

    // 4. Trigger partial stage regeneration to create immutable Version v2
    await page.getByTestId("regenerate-stage-lesson-structure").click();
    await expect(
      page.getByText(/Inspecting Version v2/i)
    ).toBeVisible({ timeout: 25_000 });

    // 5. Launch live 3D Preview Workspace (?previewJobId=...)
    const previewLink = page.getByRole("link", {
      name: /Preview in 3D Workspace/i,
    });
    await expect(previewLink).toBeVisible();
    const previewHref = await previewLink.getAttribute("href");
    expect(previewHref).toContain("previewJobId=");

    await page.goto(previewHref!);
    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("lesson-player")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId("lesson-flow-legend")).toBeVisible({
      timeout: 20_000,
    });

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(200);
    expect(box!.height).toBeGreaterThan(200);

    // Wait briefly for frames to paint then verify non-blank WebGL canvas screenshot
    await page.waitForTimeout(450);
    const previewShot = await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase8-3d-preview-desktop.png"),
    });
    assertNonBlankCanvasScreenshot(previewShot);

    // Verify dynamic AI lesson LLD drill-down works inside the live 3D workspace
    await page
      .getByTestId("inspection-panel")
      .getByRole("button", { name: "Policy Gateway" })
      .click();
    const drillBtn = page.getByTestId("lld-drilldown-button");
    await expect(drillBtn).toBeEnabled({ timeout: 10_000 });
    await drillBtn.click();
    await expect(page.getByTestId("lld-navigation-bar")).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByRole("button", { name: "LLD", exact: true })
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Gateway Internals/i).first()).toBeVisible();
    await page.getByTestId("lld-return-hld-button").click();
    await expect(
      page.getByRole("button", { name: "HLD", exact: true })
    ).toHaveAttribute("aria-pressed", "true");

    // 6. Return to /studio, approve v2 & publish into Phase 7
    await page.goto("/studio");
    await expect(page.getByText(/Inspecting Version v2/i)).toBeVisible({
      timeout: 15_000,
    });

    await page.locator("#studio-tab-versions").click();
    await page
      .locator("#studio-review-notes")
      .fill("Approved after verifying Gates 1-5 and 3D WebGL preview.");
    await page.getByRole("button", { name: /^Approve$/ }).click();
    await expect(page.getByTestId("publish-version-btn")).toBeEnabled({
      timeout: 10_000,
    });
    await page.getByTestId("publish-version-btn").click();
    await expect(
      page.getByTestId("rollback-publication-btn")
    ).toBeEnabled({ timeout: 15_000 });

    // Capture mobile Studio layout screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    const overflowMobile = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(overflowMobile).toBe(true);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "phase8-studio-mobile.png"),
      fullPage: false,
    });

    // 7. Verify published AI lesson appears in /learn, enrolls, opens in Phase 7 & submits server-graded quiz
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/learn/path-scalability-reliability");
    const publishedCourseLink = page
      .getByRole("link", { name: new RegExp(topicTitle, "i") })
      .first();
    await expect(publishedCourseLink).toBeVisible({ timeout: 15_000 });
    await publishedCourseLink.click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: new RegExp(`${topicTitle} Architecture`, "i"),
      })
    ).toBeVisible({ timeout: 15_000 });

    const lessonDetailLink = page
      .getByRole("link", { name: new RegExp(`^${topicTitle}$`, "i") })
      .first();
    await expect(lessonDetailLink).toBeVisible({ timeout: 10_000 });
    await lessonDetailLink.click();

    await expect(page).toHaveURL(/\/learn\/[^/]+\/[^/]+\/lesson-/);
    await expect(
      page.getByRole("heading", { level: 1, name: new RegExp(`^${topicTitle}$`, "i") })
    ).toBeVisible({ timeout: 15_000 });

    // Submit embedded published AI assessment unconditionally (select first option in every question group)
    const submitQuizBtn = page
      .getByRole("button", { name: /Submit Assessment/i })
      .first();
    await expect(submitQuizBtn).toBeVisible({ timeout: 10_000 });
    const fieldsets = page.locator("fieldset");
    const count = await fieldsets.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const firstInput = fieldsets.nth(i).locator("input").first();
      await firstInput.check();
    }
    await submitQuizBtn.click();
    await expect(
      page.getByText(/PASSED|NEEDS REVIEW/i).first()
    ).toBeVisible({
      timeout: 10_000,
    });

    // 8. Return to /studio and verify Rollback succeeds cleanly
    await page.goto("/studio");
    await page.locator("#studio-tab-versions").click();
    const rollbackBtn = page.getByTestId("rollback-publication-btn");
    await expect(rollbackBtn).toBeEnabled({ timeout: 10_000 });
    await rollbackBtn.click();
    await expect(rollbackBtn).toBeDisabled({ timeout: 10_000 });

    expect(guards.consoleErrors).toHaveLength(0);
    expect(guards.pageErrors).toHaveLength(0);
  });
});
