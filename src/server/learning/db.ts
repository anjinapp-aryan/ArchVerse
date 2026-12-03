import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface SchemaMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export interface AppliedMigrationRecord {
  readonly version: number;
  readonly name: string;
  readonly appliedAt: string;
}

export interface DatabaseDiagnostics {
  readonly dbPath: string;
  readonly appliedMigrations: readonly AppliedMigrationRecord[];
  readonly journalMode: string;
  readonly foreignKeysEnabled: boolean;
  readonly busyTimeoutMs: number;
  readonly integrityCheckOk: boolean;
  readonly tableRowCounts: Readonly<Record<string, number>>;
}

export const ARCHVERSE_PERSISTED_TABLES = [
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
] as const;

const DIAGNOSTIC_TABLE_ALLOWLIST: readonly string[] = [
  ...ARCHVERSE_PERSISTED_TABLES,
  "schema_migrations",
];

const DB_REGISTRY_KEY = Symbol.for("archverse.learning.dbRegistry");

type GlobalWithDbRegistry = typeof globalThis & {
  [DB_REGISTRY_KEY]?: Map<string, DatabaseSync>;
};

function getDbRegistry(): Map<string, DatabaseSync> {
  const globalObj = globalThis as GlobalWithDbRegistry;
  if (!globalObj[DB_REGISTRY_KEY]) {
    globalObj[DB_REGISTRY_KEY] = new Map<string, DatabaseSync>();
  }
  return globalObj[DB_REGISTRY_KEY];
}

export const LEARNING_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    name: "001_initial_learning_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS learners (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('anonymous', 'account')),
        email TEXT UNIQUE,
        password_hash TEXT,
        display_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_learner_id
        ON sessions(learner_id);

      CREATE TABLE IF NOT EXISTS enrollments (
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        path_id TEXT NOT NULL,
        enrolled_at TEXT NOT NULL,
        last_accessed_at TEXT NOT NULL,
        PRIMARY KEY (learner_id, path_id)
      );

      CREATE INDEX IF NOT EXISTS idx_enrollments_learner_id
        ON enrollments(learner_id);

      CREATE TABLE IF NOT EXISTS lesson_progress (
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        lesson_id TEXT NOT NULL,
        path_id TEXT NOT NULL,
        course_id TEXT NOT NULL,
        module_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('not-started', 'in-progress', 'completed')),
        visited_chapter_ids_json TEXT NOT NULL,
        completed_chapter_ids_json TEXT NOT NULL,
        visited_step_ids_json TEXT NOT NULL,
        completed_activity_ids_json TEXT NOT NULL,
        visited_lld_blueprint_ids_json TEXT NOT NULL,
        last_chapter_id TEXT,
        last_time_ms REAL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (learner_id, lesson_id)
      );

      CREATE INDEX IF NOT EXISTS idx_lesson_progress_learner_id
        ON lesson_progress(learner_id);

      CREATE TABLE IF NOT EXISTS assessment_attempts (
        attempt_id TEXT NOT NULL,
        learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        assessment_id TEXT NOT NULL,
        submission_key TEXT,
        submitted_at TEXT NOT NULL,
        answers_json TEXT NOT NULL,
        score REAL NOT NULL,
        max_score REAL NOT NULL,
        score_pct REAL NOT NULL,
        passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
        question_results_json TEXT NOT NULL,
        PRIMARY KEY (learner_id, attempt_id),
        UNIQUE (learner_id, submission_key)
      );

      CREATE INDEX IF NOT EXISTS idx_assessment_attempts_learner_assessment
        ON assessment_attempts(learner_id, assessment_id, submitted_at);

      CREATE TABLE IF NOT EXISTS resume_state (
        learner_id TEXT PRIMARY KEY REFERENCES learners(id) ON DELETE CASCADE,
        path_id TEXT NOT NULL,
        course_id TEXT NOT NULL,
        module_id TEXT NOT NULL,
        lesson_id TEXT NOT NULL,
        chapter_id TEXT,
        time_ms REAL,
        phase5_lesson_id TEXT,
        lld_blueprint_id TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "002_phase8_ai_content_factory",
    sql: `
      ALTER TABLE learners ADD COLUMN role TEXT NOT NULL DEFAULT 'learner';

      CREATE TABLE IF NOT EXISTS factory_jobs (
        id TEXT PRIMARY KEY,
        owner_learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
        idempotency_key TEXT,
        brief_json TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        status TEXT NOT NULL,
        current_stage TEXT NOT NULL,
        stages_json TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        usage_json TEXT NOT NULL,
        active_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_learner_id, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_factory_jobs_owner_updated
        ON factory_jobs(owner_learner_id, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_jobs_status_updated
        ON factory_jobs(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS factory_versions (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES factory_jobs(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        bundle_json TEXT NOT NULL,
        validation_report_json TEXT NOT NULL,
        bundle_hash TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES learners(id),
        created_at TEXT NOT NULL,
        UNIQUE (job_id, version_number)
      );

      CREATE INDEX IF NOT EXISTS idx_factory_versions_job_version
        ON factory_versions(job_id, version_number DESC);

      CREATE TABLE IF NOT EXISTS factory_review_decisions (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES factory_jobs(id) ON DELETE CASCADE,
        version_id TEXT NOT NULL REFERENCES factory_versions(id) ON DELETE CASCADE,
        reviewer_id TEXT NOT NULL REFERENCES learners(id),
        decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'changes-requested')),
        notes TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_factory_review_decisions_job_created
        ON factory_review_decisions(job_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_review_decisions_version
        ON factory_review_decisions(version_id);

      CREATE TABLE IF NOT EXISTS factory_published_content (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES factory_jobs(id),
        version_id TEXT NOT NULL REFERENCES factory_versions(id),
        slug TEXT NOT NULL,
        target_path_id TEXT NOT NULL,
        target_lesson_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('published', 'rolled-back')),
        published_by TEXT NOT NULL REFERENCES learners(id),
        published_at TEXT NOT NULL,
        rolled_back_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_factory_published_status_path
        ON factory_published_content(status, target_path_id, published_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_published_lesson
        ON factory_published_content(target_lesson_id, status);

      CREATE INDEX IF NOT EXISTS idx_factory_published_job
        ON factory_published_content(job_id, published_at DESC);

      CREATE TABLE IF NOT EXISTS factory_audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        job_id TEXT,
        version_id TEXT,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_factory_audit_logs_job_created
        ON factory_audit_logs(job_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_audit_logs_actor_created
        ON factory_audit_logs(actor_id, created_at DESC);
    `,
  },
  {
    version: 3,
    name: "003_phase9_production_indexes_and_integrity",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_revoked
        ON sessions(expires_at, revoked_at);

      CREATE INDEX IF NOT EXISTS idx_factory_versions_job_version
        ON factory_versions(job_id, version_number DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_published_lesson_status
        ON factory_published_content(target_lesson_id, status, published_at DESC);

      CREATE INDEX IF NOT EXISTS idx_factory_audit_job_created
        ON factory_audit_logs(job_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_assessment_attempts_learner_submitted
        ON assessment_attempts(learner_id, submitted_at DESC);
    `,
  },
];

/**
 * Resolves the active SQLite database path from an explicit override,
 * `process.env.ARCHVERSE_DB_PATH`, or the default workspace data directory.
 */
export function resolveDatabasePath(explicitPath?: string): string {
  const raw = explicitPath ?? process.env.ARCHVERSE_DB_PATH;
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    return trimmed === ":memory:" ? ":memory:" : path.resolve(trimmed);
  }
  return path.resolve(process.cwd(), "data", "archverse-learning.db");
}

/**
 * Runs an operation inside an immediate SQLite write transaction (or a
 * savepoint if already nested inside a transaction).
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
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

function hasTableColumn(
  db: DatabaseSync,
  tableName: "learners",
  columnName: string
): boolean {
  const columns = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;
  return columns.some((col) => col.name === columnName);
}

/**
 * Applies all pending forward SQL migrations idempotently and records them in
 * `schema_migrations`.
 */
export function runLearningMigrations(db: DatabaseSync): void {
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

  for (const migration of LEARNING_MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    withTransaction(db, () => {
      let sqlToExec = migration.sql;
      if (
        migration.version === 2 &&
        hasTableColumn(db, "learners", "role")
      ) {
        sqlToExec = sqlToExec.replace(
          /ALTER\s+TABLE\s+learners\s+ADD\s+COLUMN\s+role\s+[^;]+;/i,
          ""
        );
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

/**
 * Lists applied schema migrations in ascending version order.
 */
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

/**
 * Returns read-only health diagnostics and non-sensitive aggregate row counts
 * per table (zero PII, email, or session token fields).
 */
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
 * Returns the path-keyed singleton `DatabaseSync` connection with WAL mode
 * (for file-backed databases), foreign keys enabled, busy timeout configured,
 * and migrations applied.
 */
export function getDatabase(dbPath?: string): DatabaseSync {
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

/**
 * Closes any tracked `DatabaseSync` connection for the given path without
 * deleting files. Returns `true` if an open connection was closed.
 */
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

/**
 * Closes all tracked `DatabaseSync` connections without deleting files.
 */
export function closeAllDatabases(): void {
  const registry = getDbRegistry();
  for (const [key, db] of registry.entries()) {
    try {
      if (db.isOpen) {
        if (key !== ":memory:") {
          try {
            db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
          } catch {
            // Ignore checkpoint errors during shutdown (e.g., read-only DB)
          }
        }
        db.close();
      }
    } finally {
      registry.delete(key);
    }
  }
}

/**
 * Closes and clears tracked database(s) for tests, removing SQLite files (and
 * WAL/SHM sidecars) when a file-backed database path is targeted.
 */
export function resetDatabaseForTests(dbPath?: string): void {
  const registry = getDbRegistry();

  if (dbPath !== undefined) {
    const resolved = resolveDatabasePath(dbPath);
    closeDatabaseAtPath(resolved);
    if (resolved !== ":memory:") {
      fs.rmSync(resolved, { force: true });
      fs.rmSync(`${resolved}-wal`, { force: true });
      fs.rmSync(`${resolved}-shm`, { force: true });
    }
    return;
  }

  const openFilePaths = [...registry.keys()].filter((p) => p !== ":memory:");
  closeAllDatabases();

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
