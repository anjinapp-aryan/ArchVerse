import fs from "node:fs";
import path from "node:path";
import { PostgresDatabaseAdapter } from "./adapters/postgres/postgresAdapter";
import {
  closeAllSqliteDatabases,
  resolveSqlitePath,
  SqliteDatabaseAdapter,
} from "./adapters/sqlite/sqliteAdapter";
import {
  DatabaseConfigurationError,
  type DatabaseAdapter,
  type DatabaseConnectionOptions,
  type DatabaseProvider,
} from "./types";

export * from "./types";
export * from "./sqlUtils";
export { SQLITE_MIGRATIONS } from "./migrations/sqliteMigrations";
export { POSTGRES_MIGRATIONS } from "./migrations/postgresMigrations";
export {
  SqliteDatabaseAdapter,
  closeAllSqliteDatabases,
  resolveSqlitePath,
} from "./adapters/sqlite/sqliteAdapter";
export { PostgresDatabaseAdapter } from "./adapters/postgres/postgresAdapter";
export { PGliteDatabaseAdapter } from "./adapters/postgres/pgliteAdapter";

const ADAPTER_REGISTRY_KEY = Symbol.for("archverse.database.adapterRegistry");
const OVERRIDE_ADAPTER_KEY = Symbol.for("archverse.database.overrideAdapter");

type GlobalWithAdapterRegistry = typeof globalThis & {
  [ADAPTER_REGISTRY_KEY]?: Map<string, DatabaseAdapter>;
  [OVERRIDE_ADAPTER_KEY]?: DatabaseAdapter | null;
};

function getAdapterRegistry(): Map<string, DatabaseAdapter> {
  const globalObj = globalThis as GlobalWithAdapterRegistry;
  if (!globalObj[ADAPTER_REGISTRY_KEY]) {
    globalObj[ADAPTER_REGISTRY_KEY] = new Map<string, DatabaseAdapter>();
  }
  return globalObj[ADAPTER_REGISTRY_KEY];
}

/**
 * Resolves the active persistence provider (`"sqlite"` or `"postgres"`).
 * Fails loudly if Vercel serverless runs without PostgreSQL configured, or if
 * `DATABASE_PROVIDER` has an unrecognized value.
 */
export function resolveDatabaseProvider(
  explicitProvider?: DatabaseProvider,
  env: Readonly<Record<string, string | undefined>> = process.env
): DatabaseProvider {
  if (explicitProvider) {
    return explicitProvider;
  }

  const raw = env.DATABASE_PROVIDER?.trim().toLowerCase();
  if (raw === "postgres" || raw === "postgresql") {
    return "postgres";
  }
  if (raw === "sqlite") {
    if (env.VERCEL === "1" && env.ARCHVERSE_ALLOW_EPHEMERAL_SQLITE !== "true") {
      throw new DatabaseConfigurationError(
        "DATABASE_PROVIDER=sqlite cannot be used on Vercel serverless deployments (ephemeral filesystem). Configure DATABASE_PROVIDER=postgres and Neon DATABASE_URL."
      );
    }
    return "sqlite";
  }
  if (raw && raw.length > 0) {
    throw new DatabaseConfigurationError(
      `Unsupported DATABASE_PROVIDER "${raw}". Expected "sqlite" or "postgres".`
    );
  }

  const dbUrl = env.DATABASE_URL?.trim();
  if (
    dbUrl &&
    (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://"))
  ) {
    return "postgres";
  }

  if (env.VERCEL === "1" && env.ARCHVERSE_ALLOW_EPHEMERAL_SQLITE !== "true") {
    throw new DatabaseConfigurationError(
      "Vercel deployment requires DATABASE_PROVIDER=postgres and Neon DATABASE_URL. Never silently fall back to ephemeral SQLite."
    );
  }

  return "sqlite";
}

/**
 * Sets an explicit test/custom `DatabaseAdapter` override (e.g. `PGliteDatabaseAdapter`
 * for isolated PostgreSQL integration tests). Pass `null` to clear.
 */
export function setDatabaseAdapterOverride(
  adapter: DatabaseAdapter | null
): void {
  const globalObj = globalThis as GlobalWithAdapterRegistry;
  globalObj[OVERRIDE_ADAPTER_KEY] = adapter;
}

/**
 * Returns the cached `DatabaseAdapter` matching `options` (or active env config).
 */
export function getDatabaseAdapter(
  options?: DatabaseConnectionOptions
): DatabaseAdapter {
  const globalObj = globalThis as GlobalWithAdapterRegistry;
  if (
    globalObj[OVERRIDE_ADAPTER_KEY] &&
    !options?.dbPath &&
    !options?.databaseUrl &&
    !options?.provider
  ) {
    return globalObj[OVERRIDE_ADAPTER_KEY];
  }

  const provider = resolveDatabaseProvider(options?.provider);
  const registry = getAdapterRegistry();

  if (provider === "postgres") {
    const databaseUrl =
      options?.databaseUrl?.trim() || process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new DatabaseConfigurationError(
        "DATABASE_URL is required when DATABASE_PROVIDER=postgres."
      );
    }
    const databaseUrlDirect =
      options?.databaseUrlDirect?.trim() ||
      process.env.DATABASE_URL_DIRECT?.trim();
    const cacheKey = `postgres:${databaseUrl}:${databaseUrlDirect ?? ""}`;
    let existing = registry.get(cacheKey);
    if (!existing) {
      existing = new PostgresDatabaseAdapter({
        databaseUrl,
        databaseUrlDirect,
      });
      registry.set(cacheKey, existing);
    }
    return existing;
  }

  const resolvedPath = resolveSqlitePath(options?.dbPath);
  const cacheKey = `sqlite:${resolvedPath}`;
  let existing = registry.get(cacheKey);
  if (!existing) {
    existing = new SqliteDatabaseAdapter(options?.dbPath);
    registry.set(cacheKey, existing);
  }
  return existing;
}

/**
 * Closes all cached `DatabaseAdapter` instances and underlying SQLite handles.
 */
export async function closeAllDatabaseAdapters(): Promise<void> {
  const registry = getAdapterRegistry();
  const entries = [...registry.entries()];
  for (const [key, adapter] of entries) {
    try {
      await adapter.close();
    } finally {
      registry.delete(key);
    }
  }
  closeAllSqliteDatabases();
}

/**
 * Resets all cached adapters and removes test SQLite files (for Vitest teardown).
 */
export async function resetDatabaseAdaptersForTests(
  dbPath?: string
): Promise<void> {
  const globalObj = globalThis as GlobalWithAdapterRegistry;
  if (globalObj[OVERRIDE_ADAPTER_KEY]) {
    await globalObj[OVERRIDE_ADAPTER_KEY].close();
    globalObj[OVERRIDE_ADAPTER_KEY] = null;
  }

  const registry = getAdapterRegistry();
  const sqlitePathsToDelete: string[] = [];

  if (dbPath !== undefined) {
    const resolved = resolveSqlitePath(dbPath);
    const cacheKey = `sqlite:${resolved}`;
    const adapter = registry.get(cacheKey);
    if (adapter) {
      await adapter.close();
      registry.delete(cacheKey);
    }
    if (resolved !== ":memory:") {
      sqlitePathsToDelete.push(resolved);
    }
  } else {
    for (const [key, adapter] of [...registry.entries()]) {
      await adapter.close();
      registry.delete(key);
      if (key.startsWith("sqlite:")) {
        const p = key.slice("sqlite:".length);
        if (p !== ":memory:") {
          sqlitePathsToDelete.push(p);
        }
      }
    }
    const envPath = process.env.ARCHVERSE_DB_PATH?.trim();
    if (envPath && envPath !== ":memory:") {
      sqlitePathsToDelete.push(path.resolve(envPath));
    }
  }

  closeAllSqliteDatabases();
  for (const filePath of new Set(sqlitePathsToDelete)) {
    fs.rmSync(filePath, { force: true });
    fs.rmSync(`${filePath}-wal`, { force: true });
    fs.rmSync(`${filePath}-shm`, { force: true });
  }
}
