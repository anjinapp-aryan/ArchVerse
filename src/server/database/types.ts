export type DatabaseDialect = "sqlite" | "postgres";
export type DatabaseProvider = "sqlite" | "postgres";

export type SqlParam = string | number | boolean | null;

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

export interface ExecuteResult {
  readonly changes: number;
}

export interface DatabaseDiagnostics {
  readonly provider: DatabaseProvider;
  readonly dialect: DatabaseDialect;
  readonly dbPath: string;
  readonly appliedMigrations: readonly AppliedMigrationRecord[];
  readonly journalMode: string;
  readonly foreignKeysEnabled: boolean;
  readonly busyTimeoutMs: number;
  readonly integrityCheckOk: boolean;
  readonly tableRowCounts: Readonly<Record<string, number>>;
}

export interface DatabaseQueryRunner {
  readonly dialect: DatabaseDialect;
  queryAll<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T | null>;
  execute(sql: string, params?: readonly SqlParam[]): Promise<ExecuteResult>;
  exec(sql: string): Promise<void>;
}

export interface DatabaseAdapter extends DatabaseQueryRunner {
  readonly provider: DatabaseProvider;
  readonly identifier: string;
  transaction<T>(fn: (tx: DatabaseQueryRunner) => Promise<T>): Promise<T>;
  ensureMigrated(): Promise<void>;
  listAppliedMigrations(): Promise<AppliedMigrationRecord[]>;
  getDiagnostics(): Promise<DatabaseDiagnostics>;
  close(): Promise<void>;
}

export interface DatabaseConnectionOptions {
  readonly provider?: DatabaseProvider;
  readonly dbPath?: string;
  readonly databaseUrl?: string;
  readonly databaseUrlDirect?: string;
}

export class DatabaseConfigurationError extends Error {
  readonly code = "DATABASE_MISCONFIGURED";
  readonly status = 500;

  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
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
  "workbench_architectures",
  "workbench_experiments",
  "challenge_progress",
  "challenge_attempts",
] as const;

export const DIAGNOSTIC_TABLE_ALLOWLIST: readonly string[] = [
  ...ARCHVERSE_PERSISTED_TABLES,
  "schema_migrations",
];
