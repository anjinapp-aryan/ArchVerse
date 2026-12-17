#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const ARCHVERSE_PERSISTED_TABLES = [
  "learners",
  "sessions",
  "enrollments",
  "lesson_progress",
  "assessment_attempts",
  "resume_state",
  "factory_jobs",
  "factory_versions",
  "factory_review_decisions",
  "factory_published_content",
  "factory_audit_logs",
  "workbench_architectures",
  "workbench_experiments",
];

const MINIMUM_EXPECTED_SCHEMA_VERSION = 4;

/** Tables added after the minimum schema: optional in older (pre-migration) backups. */
const TABLE_INTRODUCED_IN_VERSION = {
  workbench_architectures: 5,
  workbench_experiments: 6,
};

function printUsage() {
  const usage = [
    "ArchVerse SQLite Backup & Restore CLI (Node node:sqlite)",
    "",
    "Usage:",
    "  node scripts/db-backup-restore.mjs backup  --out <backupPath> [--db <sourceDbPath>]",
    "  node scripts/db-backup-restore.mjs restore --in <backupPath>  --to <targetDbPath>",
    "  node scripts/db-backup-restore.mjs verify  --in <backupPath>  [--min-schema <version>]",
    "",
    "Options:",
    "  --out <path>          Target backup SQLite file path",
    "  --db <path>           Source SQLite DB path (defaults to ARCHVERSE_DB_PATH or ./data/archverse-learning.db)",
    "  --in <path>           Input backup SQLite file path",
    "  --to <path>           Destination SQLite DB file path for restore",
    "  --min-schema <num>    Minimum required schema_migrations version (default: 4)",
    "  -h, --help            Show this help message",
  ].join("\n");
  console.log(usage);
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    return { help: true, command: null, flags: {} };
  }

  const command = args[0];
  if (!command || command.startsWith("-")) {
    throw new Error(`Missing or invalid subcommand: ${command ?? "(none)"}`);
  }

  const flags = {};
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const eqIndex = token.indexOf("=");
    if (eqIndex > 2) {
      const key = token.slice(2, eqIndex);
      const val = token.slice(eqIndex + 1);
      flags[key] = val;
      continue;
    }

    const key = token.slice(2);
    if (key === "force") {
      flags[key] = "true";
      continue;
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`Flag --${key} requires a value.`);
    }
    flags[key] = next;
    i += 1;
  }

  return { help: false, command, flags };
}

function resolveSourceDbPath(explicitPath) {
  const raw = explicitPath ?? process.env.ARCHVERSE_DB_PATH;
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (trimmed === ":memory:") {
      throw new Error("CLI cannot operate on an :memory: database.");
    }
    return path.resolve(trimmed);
  }
  return path.resolve(process.cwd(), "data", "archverse-learning.db");
}

function assertFilePath(rawPath, flagName) {
  if (!rawPath || rawPath.trim().length === 0) {
    throw new Error(`Missing required argument ${flagName}.`);
  }
  const trimmed = rawPath.trim();
  if (trimmed === ":memory:") {
    throw new Error(`${flagName} cannot be ":memory:".`);
  }
  return path.resolve(trimmed);
}

function computeFileSha256(filePath) {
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

function removeSidecars(dbFilePath) {
  fs.rmSync(`${dbFilePath}-wal`, { force: true });
  fs.rmSync(`${dbFilePath}-shm`, { force: true });
  fs.rmSync(`${dbFilePath}-journal`, { force: true });
}

function buildStagingPath(targetFilePath, tag) {
  const dir = path.dirname(targetFilePath);
  const base = path.basename(targetFilePath);
  return path.join(
    dir,
    `.${base}.${tag}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  );
}

function verifyBackupFile(backupFilePath, minSchemaVersion = MINIMUM_EXPECTED_SCHEMA_VERSION) {
  const resolvedBackupPath = assertFilePath(backupFilePath, "--in");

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
    const integrityRows = db.prepare("PRAGMA integrity_check;").all();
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
      .all();
    const tableNames = new Set(tableRows.map((row) => row.name));

    if (!tableNames.has("schema_migrations")) {
      throw new Error(
        "Backup database is missing required schema_migrations table."
      );
    }

    const appliedMigrations = db
      .prepare(
        "SELECT version, name, applied_at AS appliedAt FROM schema_migrations ORDER BY version ASC"
      )
      .all()
      .map((row) => ({
        version: Number(row.version),
        name: String(row.name),
        appliedAt: String(row.appliedAt),
      }));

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

    const tableRowCounts = {};
    for (const tableName of ARCHVERSE_PERSISTED_TABLES) {
      if (!tableNames.has(tableName)) {
        const introducedIn = TABLE_INTRODUCED_IN_VERSION[tableName];
        if (introducedIn !== undefined && schemaVersion < introducedIn) {
          tableRowCounts[tableName] = 0;
          continue;
        }
        throw new Error(
          `Backup database is missing required table "${tableName}".`
        );
      }
      const countRow = db
        .prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`)
        .get();
      tableRowCounts[tableName] = Number(countRow?.count ?? 0);
    }

    const migrationsCountRow = db
      .prepare('SELECT COUNT(*) AS count FROM "schema_migrations"')
      .get();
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

function runBackupCommand(flags) {
  const targetBackupPath = assertFilePath(flags.out, "--out");
  const sourceDbPath = resolveSourceDbPath(flags.db);

  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`Source database file does not exist: ${sourceDbPath}`);
  }
  if (sourceDbPath === targetBackupPath) {
    throw new Error("--out must be distinct from the source database path.");
  }

  fs.mkdirSync(path.dirname(targetBackupPath), { recursive: true });
  const stagingPath = buildStagingPath(targetBackupPath, "backup");

  const sourceDb = new DatabaseSync(sourceDbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  try {
    sourceDb.exec("PRAGMA busy_timeout = 5000;");
    sourceDb.exec("PRAGMA foreign_keys = ON;");
    sourceDb.prepare("VACUUM INTO ?").run(stagingPath);
  } finally {
    if (sourceDb.isOpen) {
      sourceDb.close();
    }
  }

  try {
    const verification = verifyBackupFile(stagingPath);
    removeSidecars(targetBackupPath);
    fs.renameSync(stagingPath, targetBackupPath);

    return {
      ...verification,
      backupPath: targetBackupPath,
      sourceDbPath,
      createdAtIso: new Date().toISOString(),
    };
  } finally {
    fs.rmSync(stagingPath, { force: true });
    removeSidecars(stagingPath);
  }
}

function runRestoreCommand(flags) {
  const backupFilePath = assertFilePath(flags.in, "--in");
  const targetDbPath = assertFilePath(flags.to, "--to");

  if (backupFilePath === targetDbPath) {
    throw new Error("--to must be distinct from --in during restore.");
  }

  const verification = verifyBackupFile(
    backupFilePath,
    MINIMUM_EXPECTED_SCHEMA_VERSION
  );

  if (fs.existsSync(targetDbPath) && flags.force !== "true") {
    const targetCheckDb = new DatabaseSync(targetDbPath, { timeout: 500 });
    try {
      targetCheckDb.exec("BEGIN EXCLUSIVE");
      targetCheckDb.exec("ROLLBACK");
    } catch (error) {
      throw new Error(
        `Target database "${targetDbPath}" appears to be in use by a running process (${error instanceof Error ? error.message : String(error)}). Stop the server before restoring, or pass --force.`
      );
    } finally {
      if (targetCheckDb.isOpen) {
        targetCheckDb.close();
      }
    }
  }

  fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
  const stagingPath = buildStagingPath(targetDbPath, "restore");

  try {
    fs.copyFileSync(backupFilePath, stagingPath);
    removeSidecars(targetDbPath);
    fs.renameSync(stagingPath, targetDbPath);
  } finally {
    fs.rmSync(stagingPath, { force: true });
    removeSidecars(stagingPath);
  }

  const restoredDb = new DatabaseSync(targetDbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  try {
    restoredDb.exec("PRAGMA journal_mode = WAL;");
    restoredDb.exec("PRAGMA foreign_keys = ON;");
    restoredDb.exec("PRAGMA busy_timeout = 5000;");

    const fkRow = restoredDb.prepare("PRAGMA foreign_keys;").get();
    const foreignKeysEnabled = Number(fkRow?.foreign_keys ?? 0) === 1;
    if (!foreignKeysEnabled) {
      throw new Error("Restored database failed to enable foreign_keys.");
    }

    const qcRows = restoredDb.prepare("PRAGMA quick_check;").all();
    const integrityCheckOk =
      qcRows.length === 1 && qcRows[0]?.quick_check === "ok";
    if (!integrityCheckOk) {
      throw new Error("Restored database failed PRAGMA quick_check.");
    }

    const tableRowCounts = {};
    for (const tableName of [...ARCHVERSE_PERSISTED_TABLES, "schema_migrations"]) {
      const countRow = restoredDb
        .prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`)
        .get();
      tableRowCounts[tableName] = Number(countRow?.count ?? 0);
    }

    for (const tableName of ARCHVERSE_PERSISTED_TABLES) {
      if (tableRowCounts[tableName] !== verification.tableRowCounts[tableName]) {
        throw new Error(
          `Row count mismatch after restore for table "${tableName}": expected ${verification.tableRowCounts[tableName]}, got ${tableRowCounts[tableName]}.`
        );
      }
    }

    return {
      restored: true,
      backupPath: backupFilePath,
      restoredDbPath: targetDbPath,
      sha256: verification.sha256,
      schemaVersion: verification.schemaVersion,
      foreignKeysEnabled,
      integrityCheckOk,
      tableRowCounts,
      restoredAtIso: new Date().toISOString(),
    };
  } finally {
    if (restoredDb.isOpen) {
      restoredDb.close();
    }
  }
}

function main() {
  const parsed = parseCliArgs(process.argv);
  if (parsed.help) {
    printUsage();
    return;
  }

  if (parsed.command === "backup") {
    const result = runBackupCommand(parsed.flags);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (parsed.command === "verify") {
    const minSchemaRaw = parsed.flags["min-schema"];
    const minSchemaVersion =
      minSchemaRaw !== undefined
        ? Number.parseInt(minSchemaRaw, 10)
        : MINIMUM_EXPECTED_SCHEMA_VERSION;
    if (!Number.isInteger(minSchemaVersion) || minSchemaVersion < 1) {
      throw new Error(`Invalid --min-schema value: ${minSchemaRaw}`);
    }
    const result = verifyBackupFile(parsed.flags.in, minSchemaVersion);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (parsed.command === "restore") {
    const result = runRestoreCommand(parsed.flags);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error(
    `Unknown command "${parsed.command}". Expected: backup | restore | verify.`
  );
}

try {
  main();
} catch (error) {
  console.error(
    `[db-backup-restore] ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
