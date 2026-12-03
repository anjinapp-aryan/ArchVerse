import { NextResponse } from "next/server";
import { getDatabase, LEARNING_MIGRATIONS } from "@/server/learning/db";
import {
  createRequestLogger,
  logStartupDiagnosticsOnce,
  recordHttpRequest,
} from "@/server/observability";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const REQUIRED_MIGRATIONS_COUNT = LEARNING_MIGRATIONS.length;

interface DatabaseCheckResult {
  readonly ok: boolean;
  readonly migrationsApplied: number;
  readonly requiredMigrations: number;
  readonly quickCheck: "ok" | "failed";
  readonly error?: string;
}

function checkDatabaseReadiness(): DatabaseCheckResult {
  // Always read strictly from server environment configuration (process.env.ARCHVERSE_DB_PATH).
  // Never accept client query parameters to probe filesystem paths.
  const db = getDatabase();

  const quickCheckRows = db.prepare("PRAGMA quick_check;").all() as Array<{
    quick_check?: string;
  }>;
  const quickCheckOk =
    quickCheckRows.length === 1 && quickCheckRows[0]?.quick_check === "ok";

  const migrationRow = db
    .prepare("SELECT COUNT(*) AS count FROM schema_migrations")
    .get() as { count?: number } | undefined;
  const migrationsApplied =
    typeof migrationRow?.count === "number" ? migrationRow.count : 0;

  const ok = quickCheckOk && migrationsApplied >= REQUIRED_MIGRATIONS_COUNT;

  return {
    ok,
    migrationsApplied,
    requiredMigrations: REQUIRED_MIGRATIONS_COUNT,
    quickCheck: quickCheckOk ? "ok" : "failed",
    ...(ok ? {} : { error: "Database schema or integrity check incomplete." }),
  };
}

/**
 * Readiness probe (`GET /api/ready`).
 * Verifies SQLite reachability, applied migrations, `PRAGMA quick_check`,
 * runtime environment posture, and non-sensitive AI provider readiness.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const reqLogger = createRequestLogger(request, "/api/ready");

  const diagnostics = logStartupDiagnosticsOnce({
    requestId: reqLogger.requestId,
    route: "/api/ready",
  });

  let databaseCheck: DatabaseCheckResult;
  try {
    databaseCheck = checkDatabaseReadiness();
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
      requiredMigrations: REQUIRED_MIGRATIONS_COUNT,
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
          databaseConfigured: diagnostics.environment.database.configured,
          databaseMode: diagnostics.environment.database.mode,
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
