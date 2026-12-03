import { AsyncLocalStorage } from "node:async_hooks";
import type { PGlite as PGliteInstance } from "@electric-sql/pglite";
import { POSTGRES_MIGRATIONS } from "../../migrations/postgresMigrations";
import {
  toIsoTimestamp,
  translateSqlitePlaceholdersToPostgres,
} from "../../sqlUtils";
import {
  DIAGNOSTIC_TABLE_ALLOWLIST,
  type AppliedMigrationRecord,
  type DatabaseAdapter,
  type DatabaseDiagnostics,
  type DatabaseQueryRunner,
  type ExecuteResult,
  type SqlParam,
} from "../../types";

/**
 * In-memory / WASM PostgreSQL adapter (`@electric-sql/pglite`) used strictly
 * for isolated PostgreSQL integration & concurrency testing in Vitest without
 * requiring Docker or live Neon credentials.
 */
export class PGliteDatabaseAdapter implements DatabaseAdapter {
  readonly provider = "postgres" as const;
  readonly dialect = "postgres" as const;
  readonly identifier: string;

  private dbPromise: Promise<PGliteInstance> | null = null;
  private readonly dataDir?: string;
  private readonly txStorage = new AsyncLocalStorage<PGliteInstance>();
  private txTail: Promise<void> = Promise.resolve();
  private migrated = false;
  private migrationPromise: Promise<void> | null = null;

  constructor(dataDir?: string) {
    this.dataDir = dataDir;
    this.identifier = dataDir ? `pglite://${dataDir}` : "pglite://memory";
  }

  private async getDb(): Promise<PGliteInstance> {
    if (!this.dbPromise) {
      this.dbPromise = (async () => {
        const { PGlite } = await import("@electric-sql/pglite");
        return new PGlite(this.dataDir);
      })();
    }
    return this.dbPromise;
  }

  async ensureMigrated(): Promise<void> {
    if (this.migrated) {
      return;
    }
    if (this.migrationPromise) {
      return this.migrationPromise;
    }

    this.migrationPromise = (async () => {
      const db = await this.getDb();
      await db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL
        );
      `);

      const appliedRes = await db.query<{ version: number }>(
        "SELECT version FROM schema_migrations ORDER BY version ASC"
      );
      const appliedVersions = new Set(
        appliedRes.rows.map((row) => Number(row.version))
      );

      for (const migration of POSTGRES_MIGRATIONS) {
        if (appliedVersions.has(migration.version)) {
          continue;
        }
        await db.exec("BEGIN");
        try {
          await db.exec(migration.sql);
          await db.query(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)",
            [migration.version, migration.name, new Date().toISOString()]
          );
          await db.exec("COMMIT");
        } catch (error) {
          await db.exec("ROLLBACK").catch(() => undefined);
          throw error;
        }
      }
      this.migrated = true;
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
    const db = this.txStorage.getStore() ?? (await this.getDb());
    const pgSql = translateSqlitePlaceholdersToPostgres(sqlText);
    const res = await db.query<T>(pgSql, params ? [...params] : []);
    return res.rows;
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
    const db = this.txStorage.getStore() ?? (await this.getDb());
    const pgSql = translateSqlitePlaceholdersToPostgres(sqlText);
    const res = await db.query(pgSql, params ? [...params] : []);
    return { changes: Number(res.affectedRows ?? 0) };
  }

  async exec(sqlText: string): Promise<void> {
    await this.ensureMigrated();
    const db = this.txStorage.getStore() ?? (await this.getDb());
    await db.exec(sqlText);
  }

  async transaction<T>(
    fn: (tx: DatabaseQueryRunner) => Promise<T>
  ): Promise<T> {
    await this.ensureMigrated();
    const activeTx = this.txStorage.getStore();
    if (activeTx) {
      const sp = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await activeTx.exec(`SAVEPOINT ${sp}`);
      try {
        const result = await fn(this);
        await activeTx.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (error) {
        await activeTx.exec(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
        await activeTx.exec(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
        throw error;
      }
    }

    let releaseLock!: () => void;
    const prevTail = this.txTail;
    this.txTail = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await prevTail;

    try {
      const db = await this.getDb();
      await db.exec("BEGIN");
      try {
        const result = await this.txStorage.run(db, () => fn(this));
        await db.exec("COMMIT");
        return result;
      } catch (error) {
        await db.exec("ROLLBACK").catch(() => undefined);
        throw error;
      }
    } finally {
      releaseLock();
    }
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
      busyTimeoutMs: 5000,
      integrityCheckOk,
      tableRowCounts,
    };
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      await db.close();
      this.dbPromise = null;
      this.migrated = false;
      this.migrationPromise = null;
    }
  }
}
