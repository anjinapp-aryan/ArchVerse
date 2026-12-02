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
      db.exec(migration.sql);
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
 * Returns the path-keyed singleton `DatabaseSync` connection with WAL mode
 * (for file-backed databases), foreign keys enabled, and migrations applied.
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
 * Closes all tracked `DatabaseSync` connections without deleting files.
 */
export function closeAllDatabases(): void {
  const registry = getDbRegistry();
  for (const [key, db] of registry.entries()) {
    try {
      if (db.isOpen) {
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
    const existing = registry.get(resolved);
    if (existing) {
      try {
        if (existing.isOpen) {
          existing.close();
        }
      } finally {
        registry.delete(resolved);
      }
    }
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
