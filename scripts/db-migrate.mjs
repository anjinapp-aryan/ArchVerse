#!/usr/bin/env node

import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Register lightweight TypeScript format hook so Node 24 loads migration
// definitions directly from src/server/database/migrations/*.ts without warnings.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    if (resolved.url && resolved.url.endsWith(".ts")) {
      return { ...resolved, format: "module-typescript" };
    }
    return resolved;
  },
});

const MIGRATION_ADVISORY_LOCK_KEY = 726491023;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function printUsage() {
  console.log(
    [
      "ArchVerse Database Migration CLI",
      "",
      "Usage:",
      "  node scripts/db-migrate.mjs [apply|status] [options]",
      "",
      "Commands:",
      "  apply                  Apply any pending forward schema migrations (default)",
      "  status                 Report applied and pending migrations without modifying DB",
      "",
      "Options:",
      "  --status               Alias for status command",
      "  --dry-run              Report pending migrations without modifying DB",
      "  --provider <provider>  Override DATABASE_PROVIDER (sqlite | postgres)",
      "  --db <path>            SQLite DB path (defaults to ARCHVERSE_DB_PATH or ./data/archverse-learning.db)",
      "  -h, --help             Show this help message",
    ].join("\n")
  );
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    return { help: true, command: "apply", flags: {} };
  }

  let command = "apply";
  let startIndex = 0;
  if (args[0] && !args[0].startsWith("--")) {
    command = args[0].trim().toLowerCase();
    startIndex = 1;
  }

  const flags = {};
  for (let i = startIndex; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }

    const eqIdx = token.indexOf("=");
    if (eqIdx > 2) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      continue;
    }

    const key = token.slice(2);
    if (key === "status" || key === "dry-run") {
      flags[key] = "true";
      continue;
    }

    const val = args[i + 1];
    if (val === undefined || val.startsWith("--")) {
      throw new Error(`Flag --${key} requires a value.`);
    }
    flags[key] = val;
    i += 1;
  }

  if (flags.status === "true") {
    command = "status";
  }

  if (command !== "apply" && command !== "status") {
    throw new Error(`Unknown command "${command}". Expected: apply | status.`);
  }

  return { help: false, command, flags };
}

function resolveDatabaseProvider(explicitProvider) {
  const raw = (explicitProvider ?? process.env.DATABASE_PROVIDER ?? "")
    .trim()
    .toLowerCase();

  if (raw === "postgres" || raw === "postgresql") {
    return "postgres";
  }
  if (raw === "sqlite") {
    if (
      process.env.VERCEL === "1" &&
      process.env.ARCHVERSE_ALLOW_EPHEMERAL_SQLITE !== "true"
    ) {
      throw new Error(
        "DATABASE_PROVIDER=sqlite cannot be used on Vercel serverless deployments. Configure DATABASE_PROVIDER=postgres."
      );
    }
    return "sqlite";
  }
  if (raw.length > 0) {
    throw new Error(
      `Unsupported DATABASE_PROVIDER "${raw}". Expected "sqlite" or "postgres".`
    );
  }

  const dbUrl = process.env.DATABASE_URL?.trim();
  if (
    dbUrl &&
    (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://"))
  ) {
    return "postgres";
  }

  if (
    process.env.VERCEL === "1" &&
    process.env.ARCHVERSE_ALLOW_EPHEMERAL_SQLITE !== "true"
  ) {
    throw new Error(
      "Vercel deployment requires DATABASE_PROVIDER=postgres and DATABASE_URL."
    );
  }

  return "sqlite";
}

function resolveSqliteDbPath(explicitPath) {
  const raw = explicitPath ?? process.env.ARCHVERSE_DB_PATH;
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (trimmed === ":memory:") {
      throw new Error('Migration CLI cannot operate on ":memory:" database.');
    }
    return path.resolve(trimmed);
  }
  return path.resolve(process.cwd(), "data", "archverse-learning.db");
}

function isPooledPostgresUrl(rawUrl) {
  const lower = rawUrl.toLowerCase();
  return lower.includes("-pooler.") || lower.includes("pgbouncer=true");
}

function resolveSslOption(rawUrl) {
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
    // Ignore malformed URLs; postgres() validates connection string
  }
  return undefined;
}

function sanitizeErrorMessage(error) {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "postgres://[REDACTED]");
}

function toIsoTimestamp(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

function summarizeMigrations(allMigrations, appliedRows, newlyAppliedRows) {
  const appliedByVersion = new Map(
    appliedRows.map((row) => [
      Number(row.version),
      {
        version: Number(row.version),
        name: String(row.name),
        appliedAt: toIsoTimestamp(row.applied_at ?? row.appliedAt),
      },
    ])
  );
  const newlyAppliedSet = new Set(
    newlyAppliedRows.map((row) => Number(row.version))
  );

  const alreadyApplied = [];
  const newlyApplied = [];
  const pending = [];

  for (const migration of allMigrations) {
    const existing = appliedByVersion.get(migration.version);
    if (newlyAppliedSet.has(migration.version) && existing) {
      newlyApplied.push(existing);
    } else if (existing) {
      alreadyApplied.push(existing);
    } else {
      pending.push({
        version: migration.version,
        name: migration.name,
      });
    }
  }

  return {
    totalMigrations: allMigrations.length,
    appliedCount: appliedByVersion.size,
    newlyAppliedCount: newlyApplied.length,
    pendingCount: pending.length,
    alreadyApplied,
    newlyApplied,
    pending,
  };
}

function hasSqliteColumn(db, tableName, columnName) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return columns.some((col) => col.name === columnName);
}

function withSyncSqliteTransaction(db, fn) {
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
      // Ignore rollback errors
    }
    throw error;
  }
}

async function runSqliteMigrationsCli({ dbPath, dryRun, mode }) {
  const { SQLITE_MIGRATIONS } = await import(
    pathToUrl(
      path.join(
        REPO_ROOT,
        "src",
        "server",
        "database",
        "migrations",
        "sqliteMigrations.ts"
      )
    )
  );

  if ((dryRun || mode === "status") && !fs.existsSync(dbPath)) {
    return {
      ok: true,
      provider: "sqlite",
      mode: dryRun ? "dry-run" : mode,
      dbPath,
      databaseExists: false,
      ...summarizeMigrations(SQLITE_MIGRATIONS, [], []),
    };
  }

  if (!dryRun && mode === "apply") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
    readOnly: dryRun || mode === "status",
  });

  try {
    if (!dryRun && mode === "apply") {
      db.exec("PRAGMA journal_mode = WAL;");
    }
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");

    const tableExistsRow = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations' LIMIT 1"
      )
      .get();

    if (dryRun || mode === "status") {
      const appliedRows = tableExistsRow
        ? db
            .prepare(
              "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
            )
            .all()
        : [];
      return {
        ok: true,
        provider: "sqlite",
        mode: dryRun ? "dry-run" : mode,
        dbPath,
        databaseExists: true,
        ...summarizeMigrations(SQLITE_MIGRATIONS, appliedRows, []),
      };
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const existingRows = db
      .prepare(
        "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
      )
      .all();
    const appliedVersions = new Set(
      existingRows.map((row) => Number(row.version))
    );
    const newlyAppliedRows = [];
    const insertStmt = db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
    );

    for (const migration of SQLITE_MIGRATIONS) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }

      const appliedAt = new Date().toISOString();
      withSyncSqliteTransaction(db, () => {
        let sqlToExec = migration.sql;
        if (
          migration.version === 2 &&
          hasSqliteColumn(db, "learners", "role")
        ) {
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
        insertStmt.run(migration.version, migration.name, appliedAt);
      });

      newlyAppliedRows.push({
        version: migration.version,
        name: migration.name,
        applied_at: appliedAt,
      });
    }

    const finalRows = db
      .prepare(
        "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
      )
      .all();

    return {
      ok: true,
      provider: "sqlite",
      mode: "apply",
      dbPath,
      databaseExists: true,
      ...summarizeMigrations(SQLITE_MIGRATIONS, finalRows, newlyAppliedRows),
    };
  } finally {
    if (db.isOpen) {
      db.close();
    }
  }
}

async function runPostgresMigrationsCli({ dryRun, mode }) {
  const { POSTGRES_MIGRATIONS } = await import(
    pathToUrl(
      path.join(
        REPO_ROOT,
        "src",
        "server",
        "database",
        "migrations",
        "postgresMigrations.ts"
      )
    )
  );

  const directUrl = process.env.DATABASE_URL_DIRECT?.trim();
  const pooledUrl = process.env.DATABASE_URL?.trim();
  const targetUrl = directUrl || pooledUrl;
  const connectionSource = directUrl ? "DATABASE_URL_DIRECT" : "DATABASE_URL";

  if (!targetUrl) {
    throw new Error(
      "DATABASE_URL_DIRECT or DATABASE_URL is required when DATABASE_PROVIDER=postgres."
    );
  }

  const { default: postgres } = await import("postgres");
  const ssl = resolveSslOption(targetUrl);
  const pooled = isPooledPostgresUrl(targetUrl);

  const sql = postgres(targetUrl, {
    max: 1,
    prepare: !pooled,
    idle_timeout: 20,
    connect_timeout: 15,
    ...(ssl ? { ssl } : {}),
    onnotice: () => {},
  });

  try {
    if (dryRun || mode === "status") {
      const tableCheck = await sql.unsafe(
        "SELECT to_regclass('public.schema_migrations') AS table_name"
      );
      const exists = Boolean(tableCheck[0]?.table_name);
      const appliedRows = exists
        ? await sql.unsafe(
            "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
          )
        : [];
      return {
        ok: true,
        provider: "postgres",
        mode: dryRun ? "dry-run" : mode,
        connectionSource,
        sslEnabled: Boolean(ssl),
        ...summarizeMigrations(POSTGRES_MIGRATIONS, appliedRows, []),
      };
    }

    const newlyAppliedRows = [];
    const finalRows = await sql.begin(async (tx) => {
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

      const existingRows = await tx.unsafe(
        "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
      );
      const appliedVersions = new Set(
        existingRows.map((row) => Number(row.version))
      );

      for (const migration of POSTGRES_MIGRATIONS) {
        if (appliedVersions.has(migration.version)) {
          continue;
        }
        const appliedAt = new Date().toISOString();
        await tx.unsafe(migration.sql);
        await tx.unsafe(
          "INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)",
          [migration.version, migration.name, appliedAt]
        );
        newlyAppliedRows.push({
          version: migration.version,
          name: migration.name,
          applied_at: appliedAt,
        });
      }

      return tx.unsafe(
        "SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC"
      );
    });

    return {
      ok: true,
      provider: "postgres",
      mode: "apply",
      connectionSource,
      sslEnabled: Boolean(ssl),
      ...summarizeMigrations(POSTGRES_MIGRATIONS, finalRows, newlyAppliedRows),
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function pathToUrl(filePath) {
  return new URL(`file:///${filePath.replace(/\\/g, "/")}`).href;
}

async function main() {
  const { help, command, flags } = parseCliArgs(process.argv);
  if (help) {
    printUsage();
    return;
  }

  const provider = resolveDatabaseProvider(flags.provider);
  const dryRun = flags["dry-run"] === "true";

  const summary =
    provider === "postgres"
      ? await runPostgresMigrationsCli({ dryRun, mode: command })
      : await runSqliteMigrationsCli({
          dbPath: resolveSqliteDbPath(flags.db),
          dryRun,
          mode: command,
        });

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(`[db-migrate] ${sanitizeErrorMessage(error)}`);
  process.exit(1);
});
