export interface SecurityHeaderEntry {
  key: string;
  value: string;
}

export interface SecurityHeadersOptions {
  readonly enableHsts?: boolean;
  readonly isDevelopment?: boolean;
}

/**
 * HSTS is opt-in in production so local `http://127.0.0.1:3000` `next start`
 * and Playwright E2E runs over plain HTTP are never forced onto HTTPS.
 */
export function shouldEnableHsts(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return (
    env.NODE_ENV === "production" && env.ARCHVERSE_ENABLE_HSTS === "true"
  );
}

/**
 * Builds a strict, WebGL/Three.js-compatible Content-Security-Policy string.
 * Supports Next.js hydration scripts, Tailwind inline styles, and Three.js
 * blob textures/workers while blocking framing, objects, and external origins.
 */
export function buildContentSecurityPolicy(options?: {
  readonly isDevelopment?: boolean;
}): string {
  const isDev =
    options?.isDevelopment ?? process.env.NODE_ENV !== "production";
  const scriptSrc = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/**
 * Returns Next.js `{ key, value }[]` security headers for `/(.*)` routes.
 */
export function getSecurityHeaders(
  options?: SecurityHeadersOptions
): SecurityHeaderEntry[] {
  const enableHsts = options?.enableHsts ?? shouldEnableHsts();

  const headers: SecurityHeaderEntry[] = [
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "X-Frame-Options",
      value: "DENY",
    },
    {
      key: "Referrer-Policy",
      value: "strict-origin-when-cross-origin",
    },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    },
    {
      key: "X-DNS-Prefetch-Control",
      value: "off",
    },
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy({
        isDevelopment: options?.isDevelopment,
      }),
    },
  ];

  if (enableHsts) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=31536000; includeSubDomains",
    });
  }

  return headers;
}

/**
 * Default ArchVerse security header set evaluated against the current runtime
 * environment.
 */
export const ARCHVERSE_SECURITY_HEADERS: readonly SecurityHeaderEntry[] =
  getSecurityHeaders();

/**
 * Convenience helper returning a Next.js `headers()` config rule array for
 * `/(.*)`.
 */
export function getNextSecurityHeaderRules(
  options?: SecurityHeadersOptions
): Array<{ source: string; headers: SecurityHeaderEntry[] }> {
  return [
    {
      source: "/(.*)",
      headers: getSecurityHeaders(options),
    },
  ];
}
