import { NextResponse } from "next/server";
import {
  getOrCreateRequestId,
  recordHttpRequest,
} from "@/server/observability";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SERVICE_NAME = "archverse";

function resolveServiceVersion(): string {
  return (
    process.env.ARCHVERSE_VERSION?.trim() ||
    process.env.npm_package_version?.trim() ||
    "0.1.0"
  );
}

/**
 * Fast liveness probe (`GET /api/health`).
 * Intentionally avoids database or external provider calls so process liveness
 * remains resilient under downstream degradation.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const startedAt = performance.now();
  const requestId = getOrCreateRequestId(request);
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

  recordHttpRequest({
    route: "/api/health",
    method: request.method,
    status: 200,
    durationMs,
  });

  return NextResponse.json(
    {
      status: "ok",
      service: SERVICE_NAME,
      version: resolveServiceVersion(),
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      requestId,
      timestampIso: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    }
  );
}
