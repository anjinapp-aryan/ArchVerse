import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const SCREENSHOT_DIR = path.resolve(
  process.cwd(),
  "test-results",
  "phase9-qa"
);

const ROUTES_TO_AUDIT = [
  { path: "/", name: "home" },
  { path: "/learn", name: "learn" },
  { path: "/lesson", name: "lesson" },
  { path: "/dashboard", name: "dashboard" },
  { path: "/account", name: "account" },
  { path: "/login", name: "login" },
  { path: "/register", name: "register" },
  { path: "/studio", name: "studio" },
] as const;

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "desktop-1280", width: 1280, height: 800 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-360", width: 360, height: 800 },
] as const;

test.describe("Phase 9 Production Readiness, Security Headers, Health & Responsive/A11y QA", () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test("verifies /api/health, /api/ready, and HTTP security + WebGL CSP headers", async ({
    request,
    page,
  }) => {
    const healthRes = await request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    expect(healthRes.headers()["cache-control"]).toContain("no-store");
    expect(healthRes.headers()["x-request-id"]).toBeTruthy();
    const healthJson = (await healthRes.json()) as {
      status: string;
      service: string;
      nodeVersion: string;
    };
    expect(healthJson.status).toBe("ok");
    expect(healthJson.service).toBe("archverse");
    expect(healthJson.nodeVersion).toMatch(/^v\d+\./);

    const readyRes = await request.get("/api/ready");
    expect(readyRes.status()).toBe(200);
    expect(readyRes.headers()["cache-control"]).toContain("no-store");
    const readyJson = (await readyRes.json()) as {
      status: string;
      checks: {
        database: { ok: boolean; migrationsApplied: number; quickCheck: string };
      };
    };
    expect(readyJson.status).toBe("ready");
    expect(readyJson.checks.database.ok).toBe(true);
    expect(readyJson.checks.database.migrationsApplied).toBeGreaterThanOrEqual(3);
    expect(readyJson.checks.database.quickCheck).toBe("ok");

    const homeRes = await page.goto("/", { waitUntil: "networkidle" });
    expect(homeRes).not.toBeNull();
    const headers = homeRes!.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["content-security-policy"]).toContain("worker-src 'self' blob:");
  });

  test("audits all primary pages across 1440/1280/768/390/360 viewports with zero horizontal overflow, keyboard accessibility, and screenshots", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("response", (res) => {
      if (res.status() >= 500) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of ROUTES_TO_AUDIT) {
        await page.goto(route.path, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(350);

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const body = document.body;
          const overflowPx = Math.max(
            0,
            doc.scrollWidth - doc.clientWidth,
            body ? body.scrollWidth - doc.clientWidth : 0
          );
          const headingCount = document.querySelectorAll(
            "h1, h2, [role='heading']"
          ).length;
          const interactiveCount = document.querySelectorAll(
            "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])"
          ).length;
          return {
            overflowPx,
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            headingCount,
            interactiveCount,
          };
        });

        expect(
          metrics.overflowPx,
          `Horizontal overflow on ${route.path} at ${vp.name} (${metrics.scrollWidth} > ${metrics.clientWidth})`
        ).toBeLessThanOrEqual(1);
        expect(
          metrics.interactiveCount,
          `No interactive controls found on ${route.path}`
        ).toBeGreaterThan(0);

        if (
          (vp.name === "desktop-1440" ||
            vp.name === "tablet-768" ||
            vp.name === "mobile-360") &&
          (route.name === "home" ||
            route.name === "learn" ||
            route.name === "lesson" ||
            route.name === "studio")
        ) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `${route.name}-${vp.name}.png`),
            fullPage: false,
          });
        }
      }
    }

    // Keyboard & form semantics check on /login and /register at 1280x800
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/login", { waitUntil: "networkidle" });
    await page.keyboard.press("Tab");
    const loginFocused = await page.evaluate(
      () => document.activeElement?.tagName ?? "NONE"
    );
    expect(["A", "BUTTON", "INPUT"]).toContain(loginFocused);
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();

    await page.goto("/register", { waitUntil: "networkidle" });
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();

    // Reduced motion media check on /lesson
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/lesson", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const canvasCount = await page.locator("canvas").count();
    expect(canvasCount).toBeGreaterThanOrEqual(1);

    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
    expect(serverErrors, `5xx errors: ${serverErrors.join("; ")}`).toEqual([]);
    expect(
      consoleErrors.filter((e) => !e.includes("favicon")),
      `Console errors: ${consoleErrors.join("; ")}`
    ).toEqual([]);
  });
});
