import { NextResponse } from "next/server";
import {
  getDatabaseAdapter,
  POSTGRES_MIGRATIONS,
  SQLITE_MIGRATIONS,
} from "@/server/database";
import {
  createRequestLogger,
  logStartupDiagnosticsOnce,
  recordHttpRequest,
} from "@/server/observability";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface DatabaseCheckResult {
  readonly ok: boolean;
  readonly migrationsApplied: number;
  readonly requiredMigrations: number;
  readonly quickCheck: "ok" | "failed";
  readonly error?: string;
}

async function checkDatabaseReadiness(): Promise<DatabaseCheckResult> {
  // Always read strictly from server environment configuration.
  // Never accept client query parameters or expose connection strings/paths.
  const adapter = getDatabaseAdapter();
  const requiredMigrations =
    adapter.dialect === "postgres"
      ? POSTGRES_MIGRATIONS.length
      : SQLITE_MIGRATIONS.length;

  const diagnostics = await adapter.getDiagnostics();
  const migrationsApplied = diagnostics.appliedMigrations.length;
  const quickCheckOk = diagnostics.integrityCheckOk;
  const ok = quickCheckOk && migrationsApplied >= requiredMigrations;

  return {
    ok,
    migrationsApplied,
    requiredMigrations,
    quickCheck: quickCheckOk ? "ok" : "failed",
    ...(ok ? {} : { error: "Database schema or integrity check incomplete." }),
  };
}

/**
 * Readiness probe (`GET /api/ready`).
 * Verifies database reachability (SQLite or PostgreSQL), applied migrations,
 * integrity check, runtime environment posture, and non-sensitive AI provider readiness.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const reqLogger = createRequestLogger(request, "/api/ready");

  const diagnostics = logStartupDiagnosticsOnce({
    requestId: reqLogger.requestId,
    route: "/api/ready",
  });

  let databaseCheck: DatabaseCheckResult;
  try {
    databaseCheck = await checkDatabaseReadiness();
    if (!databaseCheck.ok) {
      reqLogger.warn("readiness_database_incomplete", {
        migrationsApplied: databaseCheck.migrationsApplied,
        requiredMigrations: databaseCheck.requiredMigrations,
        quickCheck: databaseCheck.quickCheck,
      });
    }
  } catch (error) {
    reqLogger.error("readiness_database_failed", { error });
    databaseCheck = {
      ok: false,
      migrationsApplied: 0,
      requiredMigrations:
        diagnostics.environment.database.provider === "postgres"
          ? POSTGRES_MIGRATIONS.length
          : SQLITE_MIGRATIONS.length,
      quickCheck: "failed",
      error: "Database readiness check failed.",
    };
  }

  const isReady = databaseCheck.ok && !diagnostics.sessionSecretBlocking;
  const statusCode = isReady ? 200 : 503;

  if (!isReady && diagnostics.sessionSecretBlocking) {
    reqLogger.error("readiness_session_secret_missing", {
      nodeEnv: diagnostics.environment.nodeEnv,
      requiredInProduction: true,
    });
  }

  recordHttpRequest({
    route: "/api/ready",
    method: request.method,
    status: statusCode,
    durationMs: reqLogger.elapsedMs(),
  });

  return NextResponse.json(
    {
      status: isReady ? "ready" : "not-ready",
      service: "archverse",
      requestId: reqLogger.requestId,
      timestampIso: new Date().toISOString(),
      checks: {
        database: databaseCheck,
        environment: {
          nodeEnv: diagnostics.environment.nodeEnv,
          nodeVersion: diagnostics.environment.nodeVersion,
          databaseProvider: diagnostics.environment.database.provider,
          databaseConfigured: diagnostics.environment.database.configured,
          databaseMode: diagnostics.environment.database.mode,
          factoryExecutionMode: diagnostics.environment.factoryExecutionMode,
          sessionSecretConfigured:
            diagnostics.environment.sessionSecret.configured,
          trustProxy: diagnostics.environment.proxyTrust.trusted,
          studioBootstrapConfigured:
            diagnostics.environment.studioBootstrapEmails.configured,
        },
        aiProviders: diagnostics.environment.aiProviders.map((provider) => ({
          id: provider.id,
          configured: provider.configured,
        })),
      },
      warnings: diagnostics.warnings,
    },
    {
      status: statusCode,
      headers: {
        "Cache-Control": "no-store",
        "X-Request-Id": reqLogger.requestId,
      },
    }
  );
}
