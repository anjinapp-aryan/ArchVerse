import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as NodeDatabaseSync } from "node:sqlite";
import {
  closeAllSqliteDatabases,
  resolveSqlitePath,
  runSqliteMigrationsSync,
} from "@/server/database/adapters/sqlite/sqliteAdapter";
import {
  DIAGNOSTIC_TABLE_ALLOWLIST,
  resetDatabaseAdaptersForTests,
  SQLITE_MIGRATIONS,
  type AppliedMigrationRecord,
  type DatabaseDiagnostics,
} from "@/server/database";

export type { SchemaMigration, AppliedMigrationRecord } from "@/server/database";
export type { DatabaseDiagnostics } from "@/server/database";
export { ARCHVERSE_PERSISTED_TABLES } from "@/server/database";

const DB_REGISTRY_KEY = Symbol.for("archverse.database.sqliteRegistry");

type GlobalWithDbRegistry = typeof globalThis & {
  [DB_REGISTRY_KEY]?: Map<string, NodeDatabaseSync>;
};

function getDbRegistry(): Map<string, NodeDatabaseSync> {
  const globalObj = globalThis as GlobalWithDbRegistry;
  if (!globalObj[DB_REGISTRY_KEY]) {
    globalObj[DB_REGISTRY_KEY] = new Map<string, NodeDatabaseSync>();
  }
  return globalObj[DB_REGISTRY_KEY];
}

function loadSqliteDatabaseSync(): typeof NodeDatabaseSync {
  const mod = process.getBuiltinModule?.("node:sqlite") as
    | { DatabaseSync: typeof NodeDatabaseSync }
    | undefined;
  if (mod?.DatabaseSync) {
    return mod.DatabaseSync;
  }
  throw new Error("node:sqlite is unavailable in this runtime.");
}

export const LEARNING_MIGRATIONS = SQLITE_MIGRATIONS;

export function resolveDatabasePath(explicitPath?: string): string {
  return resolveSqlitePath(explicitPath);
}

export function withTransaction<T>(db: NodeDatabaseSync, fn: () => T): T {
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
        // Ignore secondary rollback errors
      }
      try {
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // Ignore secondary release errors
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
      // Ignore secondary rollback errors
    }
    throw error;
  }
}

export function runLearningMigrations(db: NodeDatabaseSync): void {
  runSqliteMigrationsSync(db);
}

export function listAppliedMigrations(
  dbPath?: string
): AppliedMigrationRecord[] {
  const db = getDatabase(dbPath);
  const rows = db
    .prepare(
      "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
    )
    .all() as Array<{
    version: number;
    name: string;
    applied_at: string;
  }>;

  return rows.map((row) => ({
    version: row.version,
    name: row.name,
    appliedAt: row.applied_at,
  }));
}

export function getDatabaseDiagnostics(dbPath?: string): DatabaseDiagnostics {
  const resolvedPath = resolveDatabasePath(dbPath);
  const db = getDatabase(dbPath);
  const appliedMigrations = listAppliedMigrations(dbPath);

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
  const existingTableNames = new Set(existingTablesRows.map((row) => row.name));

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
    dbPath: resolvedPath,
    appliedMigrations,
    journalMode: String(journalRow?.journal_mode ?? "unknown").toLowerCase(),
    foreignKeysEnabled: Number(fkRow?.foreign_keys ?? 0) === 1,
    busyTimeoutMs: Number(timeoutRow?.timeout ?? 0),
    integrityCheckOk:
      quickCheckRows.length === 1 && quickCheckRows[0]?.quick_check === "ok",
    tableRowCounts,
  };
}

/**
 * Legacy synchronous SQLite handle accessor preserved strictly for local SQLite
 * backup/restore utilities (`backup.ts`) and SQLite-specific migration tests.
 * Application services must use `getDatabaseAdapter()` from `@/server/database`.
 */
export function getDatabase(dbPath?: string): NodeDatabaseSync {
  const resolvedPath = resolveDatabasePath(dbPath);
  const registry = getDbRegistry();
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

  const DatabaseSync = loadSqliteDatabaseSync();
  const db = new DatabaseSync(resolvedPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  if (resolvedPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  runLearningMigrations(db);
  registry.set(resolvedPath, db);
  return db;
}

export function closeDatabaseAtPath(dbPath?: string): boolean {
  const resolved = resolveDatabasePath(dbPath);
  const registry = getDbRegistry();
  const existing = registry.get(resolved);
  if (!existing) {
    return false;
  }

  let wasOpen = false;
  try {
    if (existing.isOpen) {
      wasOpen = true;
      existing.close();
    }
  } finally {
    registry.delete(resolved);
  }
  return wasOpen;
}

export function closeAllDatabases(): void {
  const registry = getDbRegistry();
  for (const [key, db] of registry.entries()) {
    try {
      if (db.isOpen) {
        if (key !== ":memory:") {
          try {
            db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
          } catch {
            // Ignore checkpoint errors during shutdown
          }
        }
        db.close();
      }
    } finally {
      registry.delete(key);
    }
  }
  closeAllSqliteDatabases();
}

export async function resetDatabaseForTests(dbPath?: string): Promise<void> {
  const registry = getDbRegistry();

  if (dbPath !== undefined) {
    const resolved = resolveDatabasePath(dbPath);
    closeDatabaseAtPath(resolved);
    await resetDatabaseAdaptersForTests(resolved);
    if (resolved !== ":memory:") {
      fs.rmSync(resolved, { force: true });
      fs.rmSync(`${resolved}-wal`, { force: true });
      fs.rmSync(`${resolved}-shm`, { force: true });
    }
    return;
  }

  const openFilePaths = [...registry.keys()].filter((p) => p !== ":memory:");
  closeAllDatabases();
  await resetDatabaseAdaptersForTests();

  const envPath = process.env.ARCHVERSE_DB_PATH?.trim();
  if (envPath && envPath !== ":memory:") {
    openFilePaths.push(path.resolve(envPath));
  }

  for (const filePath of new Set(openFilePaths)) {
    fs.rmSync(filePath, { force: true });
    fs.rmSync(`${filePath}-wal`, { force: true });
    fs.rmSync(`${filePath}-shm`, { force: true });
  }
}
