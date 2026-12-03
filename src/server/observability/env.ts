import type { AIProviderId } from "@/engine/factory/factoryTypes";
import { listProviderStatuses } from "@/server/factory/providers";
import { logInfo, logWarn } from "./logger";

const STARTUP_DIAGNOSTICS_LOGGED_KEY = Symbol.for(
  "archverse.observability.startupDiagnosticsLogged"
);

type GlobalWithStartupState = typeof globalThis & {
  [STARTUP_DIAGNOSTICS_LOGGED_KEY]?: boolean;
};

export interface SafeProviderReadiness {
  readonly id: AIProviderId;
  readonly label: string;
  readonly configured: boolean;
  readonly defaultModel: string;
}

export interface RuntimeEnvironmentReport {
  readonly nodeEnv: string;
  readonly nodeVersion: string;
  readonly database: {
    readonly provider: "sqlite" | "postgres";
    readonly configured: boolean;
    readonly source: "env" | "default";
    readonly mode: "memory" | "file" | "remote";
  };
  readonly factoryExecutionMode: "worker" | "in-process";
  readonly vercel: boolean;
  readonly sessionSecret: {
    readonly configured: boolean;
    readonly requiredInProduction: boolean;
  };
  readonly proxyTrust: {
    readonly trusted: boolean;
    readonly source: "ARCHVERSE_TRUST_PROXY" | "VERCEL" | "none";
  };
  readonly studioBootstrapEmails: {
    readonly configured: boolean;
    readonly count: number;
  };
  readonly aiProviders: readonly SafeProviderReadiness[];
}

export interface StartupDiagnosticsReport {
  readonly environment: RuntimeEnvironmentReport;
  readonly warnings: readonly string[];
  readonly hasWarnings: boolean;
  readonly sessionSecretBlocking: boolean;
}

/**
 * Inspects runtime environment configuration without ever exposing secrets,
 * session keys, API keys, base URLs, filesystem paths, or bootstrap email strings.
 */
export function inspectRuntimeEnvironment(
  env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeEnvironmentReport {
  const nodeEnv = env.NODE_ENV?.trim() || "development";
  const rawProvider = env.DATABASE_PROVIDER?.trim().toLowerCase();
  const rawDbUrl = env.DATABASE_URL?.trim();
  const inferredPostgres =
    rawProvider === "postgres" ||
    rawProvider === "postgresql" ||
    Boolean(
      rawDbUrl &&
        (rawDbUrl.startsWith("postgres://") ||
          rawDbUrl.startsWith("postgresql://"))
    );
  const dbProvider: "sqlite" | "postgres" =
    rawProvider === "sqlite" ? "sqlite" : inferredPostgres ? "postgres" : "sqlite";

  const rawDbPath = env.ARCHVERSE_DB_PATH?.trim();
  const dbConfigured =
    dbProvider === "postgres"
      ? Boolean(rawDbUrl && rawDbUrl.length > 0)
      : Boolean(rawDbPath && rawDbPath.length > 0);
  const dbMode =
    dbProvider === "postgres"
      ? "remote"
      : rawDbPath === ":memory:"
        ? "memory"
        : "file";

  const rawExecMode = env.ARCHVERSE_FACTORY_EXECUTION_MODE?.trim().toLowerCase();
  const factoryExecutionMode: "worker" | "in-process" =
    rawExecMode === "worker"
      ? "worker"
      : rawExecMode === "in-process"
        ? "in-process"
        : env.VERCEL === "1"
          ? "worker"
          : "in-process";

  const sessionSecretConfigured = Boolean(
    env.ARCHVERSE_SESSION_SECRET && env.ARCHVERSE_SESSION_SECRET.trim().length > 0
  );
  const requiredInProduction = env.ARCHVERSE_REQUIRE_SESSION_SECRET === "true";

  const trustProxyFlag = env.ARCHVERSE_TRUST_PROXY === "true";
  const vercelFlag = env.VERCEL === "1";
  const proxyTrustSource = trustProxyFlag
    ? "ARCHVERSE_TRUST_PROXY"
    : vercelFlag
      ? "VERCEL"
      : "none";

  const rawBootstrapEmails = env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS?.trim();
  const bootstrapCount = rawBootstrapEmails
    ? rawBootstrapEmails
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0).length
    : 0;

  const aiProviders: SafeProviderReadiness[] = listProviderStatuses(env).map(
    (status) => ({
      id: status.id,
      label: status.label,
      configured: status.configured,
      defaultModel: status.defaultModel,
    })
  );

  return {
    nodeEnv,
    nodeVersion: process.version,
    database: {
      provider: dbProvider,
      configured: dbConfigured,
      source: dbConfigured ? "env" : "default",
      mode: dbMode,
    },
    factoryExecutionMode,
    vercel: vercelFlag,
    sessionSecret: {
      configured: sessionSecretConfigured,
      requiredInProduction,
    },
    proxyTrust: {
      trusted: trustProxyFlag || vercelFlag,
      source: proxyTrustSource,
    },
    studioBootstrapEmails: {
      configured: bootstrapCount > 0,
      count: bootstrapCount,
    },
    aiProviders,
  };
}

/**
 * Evaluates startup environment posture and surfaces non-sensitive warnings
 * (such as missing `ARCHVERSE_SESSION_SECRET` in production).
 */
const MIN_SESSION_SECRET_LENGTH = 32;

export function getStartupDiagnostics(
  env: Readonly<Record<string, string | undefined>> = process.env
): StartupDiagnosticsReport {
  const environment = inspectRuntimeEnvironment(env);
  const warnings: string[] = [];
  const isProduction = environment.nodeEnv === "production";
  const rawSecret = env.ARCHVERSE_SESSION_SECRET?.trim() ?? "";
  const secretTooShort =
    rawSecret.length > 0 && rawSecret.length < MIN_SESSION_SECRET_LENGTH;

  if (isProduction && !environment.sessionSecret.configured) {
    warnings.push(
      "ARCHVERSE_SESSION_SECRET is not configured in production; ephemeral per-process keys invalidate sessions across restarts."
    );
  } else if (isProduction && secretTooShort) {
    warnings.push(
      `ARCHVERSE_SESSION_SECRET is shorter than ${MIN_SESSION_SECRET_LENGTH} characters in production; configure a strong random secret (>= ${MIN_SESSION_SECRET_LENGTH} characters).`
    );
  }

  if (isProduction && environment.database.mode === "memory") {
    warnings.push(
      "ARCHVERSE_DB_PATH is set to :memory: in production; learner state will not persist across restarts."
    );
  }

  if (
    environment.vercel &&
    environment.database.provider === "sqlite" &&
    env.ARCHVERSE_ALLOW_EPHEMERAL_SQLITE !== "true"
  ) {
    warnings.push(
      "Vercel serverless requires DATABASE_PROVIDER=postgres and Neon DATABASE_URL; ephemeral SQLite is not persistent across invocations."
    );
  }

  if (environment.database.provider === "postgres" && !environment.database.configured) {
    warnings.push(
      "DATABASE_PROVIDER=postgres is selected without DATABASE_URL configured."
    );
  }

  const sessionSecretBlocking =
    environment.sessionSecret.requiredInProduction &&
    (!environment.sessionSecret.configured || secretTooShort);

  return {
    environment,
    warnings,
    hasWarnings: warnings.length > 0,
    sessionSecretBlocking,
  };
}

/**
 * Emits a single structured startup diagnostics log per Node process. Safe to
 * call idempotently from `/api/ready`.
 */
export function logStartupDiagnosticsOnce(options?: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly requestId?: string;
  readonly route?: string;
}): StartupDiagnosticsReport {
  const diagnostics = getStartupDiagnostics(options?.env);
  const globalObj = globalThis as GlobalWithStartupState;

  if (!globalObj[STARTUP_DIAGNOSTICS_LOGGED_KEY]) {
    globalObj[STARTUP_DIAGNOSTICS_LOGGED_KEY] = true;
    const payload = {
      requestId: options?.requestId,
      route: options?.route ?? "/api/ready",
      environment: {
        nodeEnv: diagnostics.environment.nodeEnv,
        nodeVersion: diagnostics.environment.nodeVersion,
        database: diagnostics.environment.database,
        sessionSecretConfigured:
          diagnostics.environment.sessionSecret.configured,
        sessionSecretRequiredInProduction:
          diagnostics.environment.sessionSecret.requiredInProduction,
        proxyTrust: diagnostics.environment.proxyTrust,
        studioBootstrapConfigured:
          diagnostics.environment.studioBootstrapEmails.configured,
        studioBootstrapCount:
          diagnostics.environment.studioBootstrapEmails.count,
        aiProviders: diagnostics.environment.aiProviders,
      },
      warnings: diagnostics.warnings,
      sessionSecretBlocking: diagnostics.sessionSecretBlocking,
    };
    if (diagnostics.hasWarnings) {
      logWarn("startup_diagnostics", payload);
    } else {
      logInfo("startup_diagnostics", payload);
    }
  }

  return diagnostics;
}

/**
 * Resets the one-time startup diagnostics log guard (primarily for tests).
 */
export function resetStartupDiagnosticsForTests(): void {
  const globalObj = globalThis as GlobalWithStartupState;
  delete globalObj[STARTUP_DIAGNOSTICS_LOGGED_KEY];
}
