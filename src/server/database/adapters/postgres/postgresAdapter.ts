import { AsyncLocalStorage } from "node:async_hooks";
import postgres, { type Sql, type TransactionSql } from "postgres";
import { POSTGRES_MIGRATIONS } from "../../migrations/postgresMigrations";
import {
  redactDatabaseUrl,
  toIsoTimestamp,
  translateSqlitePlaceholdersToPostgres,
} from "../../sqlUtils";
import {
  DatabaseConfigurationError,
  DIAGNOSTIC_TABLE_ALLOWLIST,
  type AppliedMigrationRecord,
  type DatabaseAdapter,
  type DatabaseDiagnostics,
  type DatabaseQueryRunner,
  type ExecuteResult,
  type SqlParam,
} from "../../types";

const MIGRATION_ADVISORY_LOCK_KEY = 726491023;

function isPooledPostgresUrl(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase();
  return lower.includes("-pooler.") || lower.includes("pgbouncer=true");
}

function resolveSslOption(rawUrl: string): "require" | undefined {
  try {
    const parsed = new URL(rawUrl);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    if (sslMode === "disable") {
      return undefined;
    }
    if (
      sslMode === "require" ||
      sslMode === "verify-ca" ||
      sslMode === "verify-full" ||
      parsed.hostname.endsWith(".neon.tech")
    ) {
      return "require";
    }
  } catch {
    // Ignore malformed URLs; postgres() will validate
  }
  return undefined;
}

function normalizePgParams(
  params: readonly SqlParam[] | undefined
): (string | number | boolean | null)[] {
  if (!params || params.length === 0) {
    return [];
  }
  return [...params];
}

function resolveMaxPoolSize(): number {
  const envMax = process.env.ARCHVERSE_PG_MAX_CONNECTIONS?.trim();
  if (envMax) {
    const parsed = Number.parseInt(envMax, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.min(parsed, 20);
    }
  }
  // Serverless (Vercel) keeps pool size at 1 per isolate to prevent connection explosions.
  if (process.env.VERCEL === "1" || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return 1;
  }
  return 5;
}

function createPgClient(rawUrl: string, options?: { max?: number }): Sql {
  const pooled = isPooledPostgresUrl(rawUrl);
  const ssl = resolveSslOption(rawUrl);
  return postgres(rawUrl, {
    max: options?.max ?? resolveMaxPoolSize(),
    prepare: !pooled,
    idle_timeout: 20,
    connect_timeout: 15,
    ...(ssl ? { ssl } : {}),
    onnotice: () => {
      // Suppress PostgreSQL NOTICE chatter (e.g. IF NOT EXISTS notices)
    },
  });
}

/**
 * Production Neon / PostgreSQL adapter built on `postgres` (Postgres.js).
 * - Uses `DATABASE_URL` (Neon `-pooler`) for application traffic with `prepare: false`.
 * - Uses `DATABASE_URL_DIRECT` (falling back to `DATABASE_URL`) with a PostgreSQL
 *   advisory lock for idempotent, ordered schema migrations.
 * - Propagates transactions & nested savepoints transparently via `AsyncLocalStorage`.
 */
export class PostgresDatabaseAdapter implements DatabaseAdapter {
  readonly provider = "postgres" as const;
  readonly dialect = "postgres" as const;
  readonly identifier: string;

  private readonly databaseUrl: string;
  private readonly databaseUrlDirect?: string;
  private readonly sql: Sql;
  private readonly txStorage = new AsyncLocalStorage<TransactionSql>();
  private migrationPromise: Promise<void> | null = null;
  private migrated = false;

  constructor(options: {
    readonly databaseUrl: string;
    readonly databaseUrlDirect?: string;
  }) {
    if (!options.databaseUrl || !options.databaseUrl.trim()) {
      throw new DatabaseConfigurationError(
        "DATABASE_URL is required when DATABASE_PROVIDER=postgres."
      );
    }
    this.databaseUrl = options.databaseUrl.trim();
    this.databaseUrlDirect = options.databaseUrlDirect?.trim() || undefined;
    this.identifier = redactDatabaseUrl(this.databaseUrl);
    this.sql = createPgClient(this.databaseUrl);
  }

  private getActiveExecutor(): Sql | TransactionSql {
    return this.txStorage.getStore() ?? this.sql;
  }

  async ensureMigrated(): Promise<void> {
    if (this.migrated) {
      return;
    }
    if (this.migrationPromise) {
      return this.migrationPromise;
    }

    this.migrationPromise = (async () => {
      const directUrl = this.databaseUrlDirect ?? this.databaseUrl;
      const shouldCreateDedicated =
        Boolean(this.databaseUrlDirect) &&
        this.databaseUrlDirect !== this.databaseUrl;
      const migrationSql = shouldCreateDedicated
        ? createPgClient(directUrl, { max: 1 })
        : this.sql;

      try {
        await migrationSql.begin(async (tx) => {
          await tx.unsafe(
            `SELECT pg_advisory_xact_lock(${MIGRATION_ADVISORY_LOCK_KEY})`
          );
          await tx.unsafe(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version INTEGER PRIMARY KEY,
              name TEXT NOT NULL,
              applied_at TIMESTAMPTZ NOT NULL
            )
          `);

          const appliedRows = await tx.unsafe<{ version: number }[]>(
            "SELECT version FROM schema_migrations ORDER BY version ASC"
          );
          const appliedVersions = new Set(
            appliedRows.map((row) => Number(row.version))
          );

          for (const migration of POSTGRES_MIGRATIONS) {
            if (appliedVersions.has(migration.version)) {
              continue;
            }
            await tx.unsafe(migration.sql);
            await tx.unsafe(
              "INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)",
              [migration.version, migration.name, new Date().toISOString()]
            );
          }
        });
        this.migrated = true;
      } finally {
        if (shouldCreateDedicated) {
          await migrationSql.end({ timeout: 5 });
        }
      }
    })();

    try {
      await this.migrationPromise;
    } catch (error) {
      this.migrationPromise = null;
      throw error;
    }
  }

  async queryAll<T = Record<string, unknown>>(
    sqlText: string,
    params?: readonly SqlParam[]
  ): Promise<T[]> {
    await this.ensureMigrated();
    const executor = this.getActiveExecutor();
    const pgSql = translateSqlitePlaceholdersToPostgres(sqlText);
    const rows = await executor.unsafe(pgSql, normalizePgParams(params));
    return Array.from(rows) as unknown as T[];
  }

  async queryOne<T = Record<string, unknown>>(
    sqlText: string,
    params?: readonly SqlParam[]
  ): Promise<T | null> {
    const rows = await this.queryAll<T>(sqlText, params);
    return rows[0] ?? null;
  }

  async execute(
    sqlText: string,
    params?: readonly SqlParam[]
  ): Promise<ExecuteResult> {
    await this.ensureMigrated();
    const executor = this.getActiveExecutor();
    const pgSql = translateSqlitePlaceholdersToPostgres(sqlText);
    const result = await executor.unsafe(pgSql, normalizePgParams(params));
    return { changes: Number(result.count ?? 0) };
  }

  async exec(sqlText: string): Promise<void> {
    await this.ensureMigrated();
    const executor = this.getActiveExecutor();
    await executor.unsafe(sqlText);
  }

  async transaction<T>(
    fn: (tx: DatabaseQueryRunner) => Promise<T>
  ): Promise<T> {
    await this.ensureMigrated();
    const existingTx = this.txStorage.getStore();
    if (existingTx) {
      const result = await existingTx.savepoint(async (spTx) =>
        this.txStorage.run(spTx, () => fn(this))
      );
      return result as T;
    }

    const result = await this.sql.begin(async (tx) =>
      this.txStorage.run(tx, () => fn(this))
    );
    return result as T;
  }

  async listAppliedMigrations(): Promise<AppliedMigrationRecord[]> {
    const rows = await this.queryAll<{
      version: number;
      name: string;
      applied_at: unknown;
    }>(
      "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
    );
    return rows.map((row) => ({
      version: Number(row.version),
      name: row.name,
      appliedAt: toIsoTimestamp(row.applied_at),
    }));
  }

  async getDiagnostics(): Promise<DatabaseDiagnostics> {
    await this.ensureMigrated();
    const pingRows = await this.queryAll<{ ok: number }>("SELECT 1 AS ok");
    const integrityCheckOk =
      pingRows.length === 1 && Number(pingRows[0]?.ok) === 1;

    const appliedMigrations = await this.listAppliedMigrations();

    const tableRows = await this.queryAll<{ name: string }>(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename ASC"
    );
    const existingTableNames = new Set(tableRows.map((row) => row.name));

    const tableRowCounts: Record<string, number> = {};
    for (const tableName of DIAGNOSTIC_TABLE_ALLOWLIST) {
      if (!existingTableNames.has(tableName)) {
        continue;
      }
      const countRow = await this.queryOne<{ count: string | number }>(
        `SELECT COUNT(*) AS count FROM "${tableName}"`
      );
      tableRowCounts[tableName] = Number(countRow?.count ?? 0);
    }

    return {
      provider: "postgres",
      dialect: "postgres",
      dbPath: this.identifier,
      appliedMigrations,
      journalMode: "postgres-wal",
      foreignKeysEnabled: true,
      busyTimeoutMs: 15000,
      integrityCheckOk,
      tableRowCounts,
    };
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
