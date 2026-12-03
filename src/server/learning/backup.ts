import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  ARCHVERSE_PERSISTED_TABLES,
  closeDatabaseAtPath,
  getDatabase,
  getDatabaseDiagnostics,
  LEARNING_MIGRATIONS,
  resolveDatabasePath,
  type AppliedMigrationRecord,
  type DatabaseDiagnostics,
} from "./db";

export interface BackupDatabaseOptions {
  readonly sourceDbPath?: string;
}

export interface VerifyBackupOptions {
  readonly minSchemaVersion?: number;
}

export interface BackupVerificationResult {
  readonly valid: true;
  readonly backupPath: string;
  readonly integrityCheckOk: true;
  readonly schemaVersion: number;
  readonly appliedMigrations: readonly AppliedMigrationRecord[];
  readonly tableRowCounts: Readonly<Record<string, number>>;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface BackupDatabaseResult extends BackupVerificationResult {
  readonly sourceDbPath: string;
  readonly createdAtIso: string;
}

export interface RestoreDatabaseResult {
  readonly backupPath: string;
  readonly restoredDbPath: string;
  readonly sha256: string;
  readonly diagnostics: DatabaseDiagnostics;
  readonly tableRowCounts: Readonly<Record<string, number>>;
  readonly restoredAtIso: string;
}

const MINIMUM_EXPECTED_SCHEMA_VERSION = LEARNING_MIGRATIONS.length;

function assertFileSystemPath(rawPath: string, label: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error(`${label} must be a non-empty file path.`);
  }
  if (trimmed === ":memory:") {
    throw new Error(`${label} cannot be ":memory:".`);
  }
  return path.resolve(trimmed);
}

function computeFileSha256(filePath: string): string {
  const hash = createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function removeSidecars(dbFilePath: string): void {
  fs.rmSync(`${dbFilePath}-wal`, { force: true });
  fs.rmSync(`${dbFilePath}-shm`, { force: true });
  fs.rmSync(`${dbFilePath}-journal`, { force: true });
}

function buildStagingPath(targetFilePath: string, tag: string): string {
  const dir = path.dirname(targetFilePath);
  const base = path.basename(targetFilePath);
  return path.join(
    dir,
    `.${base}.${tag}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  );
}

/**
 * Verifies a SQLite backup file in read-only mode: confirms file presence,
 * `PRAGMA integrity_check === 'ok'`, foreign key consistency, required schema
 * migrations (`>= 3`), required tables, aggregate row counts, and SHA-256.
 */
export function verifyDatabaseBackup(
  backupFilePath: string,
  options?: VerifyBackupOptions
): BackupVerificationResult {
  const resolvedBackupPath = assertFileSystemPath(
    backupFilePath,
    "backupFilePath"
  );
  const minSchemaVersion =
    options?.minSchemaVersion ?? MINIMUM_EXPECTED_SCHEMA_VERSION;

  if (!fs.existsSync(resolvedBackupPath)) {
    throw new Error(`Backup file does not exist: ${resolvedBackupPath}`);
  }
  const stat = fs.statSync(resolvedBackupPath);
  if (!stat.isFile()) {
    throw new Error(`Backup path is not a regular file: ${resolvedBackupPath}`);
  }
  if (stat.size === 0) {
    throw new Error(`Backup file is empty (0 bytes): ${resolvedBackupPath}`);
  }

  const sha256 = computeFileSha256(resolvedBackupPath);

  const db = new DatabaseSync(resolvedBackupPath, {
    readOnly: true,
    timeout: 5000,
  });

  try {
    const integrityRows = db.prepare("PRAGMA integrity_check;").all() as Array<{
      integrity_check?: string;
    }>;
    if (
      integrityRows.length !== 1 ||
      integrityRows[0]?.integrity_check !== "ok"
    ) {
      const details = integrityRows
        .map((row) => row.integrity_check ?? "unknown")
        .join("; ");
      throw new Error(
        `Backup failed SQLite integrity_check: ${details || "unknown error"}`
      );
    }

    const fkViolations = db.prepare("PRAGMA foreign_key_check;").all();
    if (fkViolations.length > 0) {
      throw new Error(
        `Backup failed foreign key integrity check (${fkViolations.length} violation(s)).`
      );
    }

    const tableRows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC"
      )
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tableRows.map((row) => row.name));

    if (!tableNames.has("schema_migrations")) {
      throw new Error(
        "Backup database is missing required schema_migrations table."
      );
    }

    const migrationRows = db
      .prepare(
        "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
      )
      .all() as Array<{
      version: number;
      name: string;
      applied_at: string;
    }>;

    const appliedMigrations: AppliedMigrationRecord[] = migrationRows.map(
      (row) => ({
        version: Number(row.version),
        name: row.name,
        appliedAt: row.applied_at,
      })
    );

    const schemaVersion = appliedMigrations.reduce(
      (max, m) => (m.version > max ? m.version : max),
      0
    );

    if (
      schemaVersion < minSchemaVersion ||
      appliedMigrations.length < minSchemaVersion
    ) {
      throw new Error(
        `Backup schema version ${schemaVersion} (count=${appliedMigrations.length}) is below required minimum ${minSchemaVersion}.`
      );
    }

    const tableRowCounts: Record<string, number> = {};
    for (const tableName of ARCHVERSE_PERSISTED_TABLES) {
      if (!tableNames.has(tableName)) {
        throw new Error(
          `Backup database is missing required table "${tableName}".`
        );
      }
      const countRow = db
        .prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`)
        .get() as { count?: number } | undefined;
      tableRowCounts[tableName] = Number(countRow?.count ?? 0);
    }

    const migrationsCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM "schema_migrations"')
      .get() as { count?: number } | undefined;
    tableRowCounts.schema_migrations = Number(migrationsCountRow?.count ?? 0);

    return {
      valid: true,
      backupPath: resolvedBackupPath,
      integrityCheckOk: true,
      schemaVersion,
      appliedMigrations,
      tableRowCounts,
      sizeBytes: stat.size,
      sha256,
    };
  } finally {
    if (db.isOpen) {
      db.close();
    }
  }
}

/**
 * Creates a consistent, atomic online SQLite backup using `VACUUM INTO ?`,
 * verifies `PRAGMA integrity_check === 'ok'`, schema migrations, aggregate row
 * counts, and SHA-256 checksum before publishing to `targetBackupPath`.
 */
export function backupSqliteDatabase(
  targetBackupPath: string,
  options?: BackupDatabaseOptions
): BackupDatabaseResult {
  const resolvedTarget = assertFileSystemPath(
    targetBackupPath,
    "targetBackupPath"
  );
  const resolvedSource = resolveDatabasePath(options?.sourceDbPath);

  if (resolvedSource !== ":memory:") {
    if (resolvedSource === resolvedTarget) {
      throw new Error(
        "targetBackupPath must be distinct from the source database path."
      );
    }
    if (!fs.existsSync(resolvedSource)) {
      throw new Error(`Source database file does not exist: ${resolvedSource}`);
    }
    if (!fs.statSync(resolvedSource).isFile()) {
      throw new Error(`Source database path is not a regular file: ${resolvedSource}`);
    }
  }

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  const stagingPath = buildStagingPath(resolvedTarget, "backup");

  try {
    const sourceDb = getDatabase(options?.sourceDbPath);
    sourceDb.prepare("VACUUM INTO ?").run(stagingPath);

    const verified = verifyDatabaseBackup(stagingPath);

    closeDatabaseAtPath(resolvedTarget);
    removeSidecars(resolvedTarget);
    fs.renameSync(stagingPath, resolvedTarget);

    return {
      ...verified,
      backupPath: resolvedTarget,
      sourceDbPath: resolvedSource,
      createdAtIso: new Date().toISOString(),
    };
  } finally {
    fs.rmSync(stagingPath, { force: true });
    removeSidecars(stagingPath);
  }
}

/**
 * Verifies a backup file first, closes any active SQLite handle for
 * `targetDbPath`, atomically restores the backup into `targetDbPath`, and
 * re-opens it to confirm foreign keys, integrity, and row counts.
 */
export function restoreSqliteDatabase(
  backupFilePath: string,
  targetDbPath: string
): RestoreDatabaseResult {
  const resolvedBackup = assertFileSystemPath(
    backupFilePath,
    "backupFilePath"
  );
  const resolvedTarget = assertFileSystemPath(targetDbPath, "targetDbPath");

  if (resolvedBackup === resolvedTarget) {
    throw new Error(
      "targetDbPath must be distinct from backupFilePath during restore."
    );
  }

  const verification = verifyDatabaseBackup(resolvedBackup, {
    minSchemaVersion: MINIMUM_EXPECTED_SCHEMA_VERSION,
  });

  fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true });
  const stagingPath = buildStagingPath(resolvedTarget, "restore");

  try {
    fs.copyFileSync(resolvedBackup, stagingPath);

    closeDatabaseAtPath(resolvedTarget);
    removeSidecars(resolvedTarget);
    fs.renameSync(stagingPath, resolvedTarget);
  } finally {
    fs.rmSync(stagingPath, { force: true });
    removeSidecars(stagingPath);
  }

  const diagnostics = getDatabaseDiagnostics(resolvedTarget);
  if (!diagnostics.foreignKeysEnabled) {
    throw new Error(
      `Restored database at "${resolvedTarget}" does not have foreign_keys enabled.`
    );
  }
  if (!diagnostics.integrityCheckOk) {
    throw new Error(
      `Restored database at "${resolvedTarget}" failed integrity verification.`
    );
  }
  if (diagnostics.appliedMigrations.length < MINIMUM_EXPECTED_SCHEMA_VERSION) {
    throw new Error(
      `Restored database at "${resolvedTarget}" has unexpected migration count (${diagnostics.appliedMigrations.length}).`
    );
  }

  for (const tableName of ARCHVERSE_PERSISTED_TABLES) {
    const expectedCount = verification.tableRowCounts[tableName] ?? 0;
    const actualCount = diagnostics.tableRowCounts[tableName] ?? -1;
    if (actualCount !== expectedCount) {
      throw new Error(
        `Row count mismatch after restore for table "${tableName}": expected ${expectedCount}, got ${actualCount}.`
      );
    }
  }

  return {
    backupPath: resolvedBackup,
    restoredDbPath: resolvedTarget,
    sha256: verification.sha256,
    diagnostics,
    tableRowCounts: diagnostics.tableRowCounts,
    restoredAtIso: new Date().toISOString(),
  };
}
