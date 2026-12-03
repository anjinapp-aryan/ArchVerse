import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as NodeDatabaseSync } from "node:sqlite";
import { SQLITE_MIGRATIONS } from "../../migrations/sqliteMigrations";
import { toIsoTimestamp } from "../../sqlUtils";
import {
  DIAGNOSTIC_TABLE_ALLOWLIST,
  type AppliedMigrationRecord,
  type DatabaseAdapter,
  type DatabaseDiagnostics,
  type DatabaseQueryRunner,
  type ExecuteResult,
  type SqlParam,
} from "../../types";

const SQLITE_REGISTRY_KEY = Symbol.for("archverse.database.sqliteRegistry");

type GlobalWithSqliteRegistry = typeof globalThis & {
  [SQLITE_REGISTRY_KEY]?: Map<string, NodeDatabaseSync>;
};

function getSqliteRegistry(): Map<string, NodeDatabaseSync> {
  const globalObj = globalThis as GlobalWithSqliteRegistry;
  if (!globalObj[SQLITE_REGISTRY_KEY]) {
    globalObj[SQLITE_REGISTRY_KEY] = new Map<string, NodeDatabaseSync>();
  }
  return globalObj[SQLITE_REGISTRY_KEY];
}

export function resolveSqlitePath(explicitPath?: string): string {
  const raw = explicitPath ?? process.env.ARCHVERSE_DB_PATH;
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    return trimmed === ":memory:" ? ":memory:" : path.resolve(trimmed);
  }
  return path.resolve(process.cwd(), "data", "archverse-learning.db");
}

function hasSqliteColumn(
  db: NodeDatabaseSync,
  tableName: string,
  columnName: string
): boolean {
  const columns = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;
  return columns.some((col) => col.name === columnName);
}

function withSyncSqliteTransaction<T>(db: NodeDatabaseSync, fn: () => T): T {
  if (db.isTransaction) {
    const sp = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (error) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      } catch {
        // Ignore
      }
      try {
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // Ignore
      }
      throw error;
    }
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }
    } catch {
      // Ignore
    }
    throw error;
  }
}

export function runSqliteMigrationsSync(db: NodeDatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
    .all() as Array<{ version: number }>;
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
  );

  for (const migration of SQLITE_MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    withSyncSqliteTransaction(db, () => {
      let sqlToExec = migration.sql;
      if (migration.version === 2 && hasSqliteColumn(db, "learners", "role")) {
        sqlToExec = sqlToExec.replace(
          /ALTER\s+TABLE\s+learners\s+ADD\s+COLUMN\s+role\s+[^;]+;/i,
          ""
        );
      }
      if (migration.version === 4) {
        const colsToCheck = [
          "worker_id",
          "lease_expires_at",
          "heartbeat_at",
          "next_retry_at",
        ];
        for (const col of colsToCheck) {
          if (hasSqliteColumn(db, "factory_jobs", col)) {
            sqlToExec = sqlToExec.replace(
              new RegExp(
                `ALTER\\s+TABLE\\s+factory_jobs\\s+ADD\\s+COLUMN\\s+${col}\\s+[^;]+;`,
                "i"
              ),
              ""
            );
          }
        }
      }
      db.exec(sqlToExec);
      insertMigration.run(
        migration.version,
        migration.name,
        new Date().toISOString()
      );
    });
  }
}

async function openSqliteDatabaseAsync(
  dbPath?: string
): Promise<NodeDatabaseSync> {
  const resolvedPath = resolveSqlitePath(dbPath);
  const registry = getSqliteRegistry();
  const existing = registry.get(resolvedPath);
  if (existing && existing.isOpen) {
    return existing;
  }
  if (existing && !existing.isOpen) {
    registry.delete(resolvedPath);
  }

  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(resolvedPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  if (resolvedPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  runSqliteMigrationsSync(db);
  registry.set(resolvedPath, db);
  return db;
}

function normalizeSqliteParams(
  params: readonly SqlParam[] | undefined
): (string | number | null)[] {
  if (!params || params.length === 0) {
    return [];
  }
  return params.map((param) => {
    if (typeof param === "boolean") {
      return param ? 1 : 0;
    }
    return param;
  });
}

/**
 * Local/self-hosted SQLite adapter built lazily on Node's `node:sqlite`.
 * Keeps `node:sqlite` out of static bundle imports so Vercel/Postgres deployments
 * never load SQLite modules.
 */
export class SqliteDatabaseAdapter implements DatabaseAdapter {
  readonly provider = "sqlite" as const;
  readonly dialect = "sqlite" as const;
  readonly identifier: string;
  private readonly dbPathOverride?: string;
  private readonly txStorage = new AsyncLocalStorage<NodeDatabaseSync>();
  private txTail: Promise<void> = Promise.resolve();

  constructor(dbPath?: string) {
    this.dbPathOverride = dbPath;
    this.identifier = resolveSqlitePath(dbPath);
  }

  private async getRunnerDb(): Promise<NodeDatabaseSync> {
    const active = this.txStorage.getStore();
    if (active && active.isOpen) {
      return active;
    }
    return openSqliteDatabaseAsync(this.dbPathOverride);
  }

  async ensureMigrated(): Promise<void> {
    await openSqliteDatabaseAsync(this.dbPathOverride);
  }

  async queryAll<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T[]> {
    const db = await this.getRunnerDb();
    const normalized = normalizeSqliteParams(params);
    return db.prepare(sql).all(...normalized) as unknown as T[];
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T | null> {
    const db = await this.getRunnerDb();
    const normalized = normalizeSqliteParams(params);
    const row = db.prepare(sql).get(...normalized) as T | undefined;
    return row ?? null;
  }

  async execute(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<ExecuteResult> {
    const db = await this.getRunnerDb();
    const normalized = normalizeSqliteParams(params);
    const res = db.prepare(sql).run(...normalized);
    return { changes: Number(res.changes ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    const db = await this.getRunnerDb();
    db.exec(sql);
  }

  async transaction<T>(
    fn: (tx: DatabaseQueryRunner) => Promise<T>
  ): Promise<T> {
    const activeTx = this.txStorage.getStore();
    if (activeTx && activeTx.isOpen) {
      const sp = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      activeTx.exec(`SAVEPOINT ${sp}`);
      try {
        const result = await fn(this);
        activeTx.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (error) {
        try {
          activeTx.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        } catch {
          // Ignore
        }
        try {
          activeTx.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {
          // Ignore
        }
        throw error;
      }
    }

    // Serialize top-level async transactions on this single SQLite connection
    // so concurrent async operations never interleave `BEGIN IMMEDIATE`.
    let releaseLock!: () => void;
    const prevTail = this.txTail;
    this.txTail = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await prevTail;

    try {
      const db = await openSqliteDatabaseAsync(this.dbPathOverride);
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await this.txStorage.run(db, () => fn(this));
        db.exec("COMMIT");
        return result;
      } catch (error) {
        try {
          if (db.isOpen && db.isTransaction) {
            db.exec("ROLLBACK");
          }
        } catch {
          // Ignore
        }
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
    const db = await openSqliteDatabaseAsync(this.dbPathOverride);
    const appliedMigrations = await this.listAppliedMigrations();

    const journalRow = db.prepare("PRAGMA journal_mode;").get() as
      | { journal_mode?: string }
      | undefined;
    const fkRow = db.prepare("PRAGMA foreign_keys;").get() as
      | { foreign_keys?: number }
      | undefined;
    const timeoutRow = db.prepare("PRAGMA busy_timeout;").get() as
      | { timeout?: number }
      | undefined;
    const quickCheckRows = db.prepare("PRAGMA quick_check;").all() as Array<{
      quick_check?: string;
    }>;

    const existingTablesRows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC"
      )
      .all() as Array<{ name: string }>;
    const existingTableNames = new Set(existingTablesRows.map((r) => r.name));

    const tableRowCounts: Record<string, number> = {};
    for (const tableName of DIAGNOSTIC_TABLE_ALLOWLIST) {
      if (!existingTableNames.has(tableName)) {
        continue;
      }
      const countRow = db
        .prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`)
        .get() as { count?: number } | undefined;
      tableRowCounts[tableName] = Number(countRow?.count ?? 0);
    }

    return {
      provider: "sqlite",
      dialect: "sqlite",
      dbPath: this.identifier,
      appliedMigrations,
      journalMode: String(journalRow?.journal_mode ?? "unknown").toLowerCase(),
      foreignKeysEnabled: Number(fkRow?.foreign_keys ?? 0) === 1,
      busyTimeoutMs: Number(timeoutRow?.timeout ?? 0),
      integrityCheckOk:
        quickCheckRows.length === 1 && quickCheckRows[0]?.quick_check === "ok",
      tableRowCounts,
    };
  }

  async close(): Promise<void> {
    const registry = getSqliteRegistry();
    const existing = registry.get(this.identifier);
    if (!existing) {
      return;
    }
    try {
      if (existing.isOpen) {
        if (this.identifier !== ":memory:") {
          try {
            existing.exec("PRAGMA wal_checkpoint(TRUNCATE);");
          } catch {
            // Ignore checkpoint failures on read-only handles
          }
        }
        existing.close();
      }
    } finally {
      registry.delete(this.identifier);
    }
  }
}

export function closeAllSqliteDatabases(): void {
  const registry = getSqliteRegistry();
  for (const [key, db] of registry.entries()) {
    try {
      if (db.isOpen) {
        if (key !== ":memory:") {
          try {
            db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
          } catch {
            // Ignore
          }
        }
        db.close();
      }
    } finally {
      registry.delete(key);
    }
  }
}
