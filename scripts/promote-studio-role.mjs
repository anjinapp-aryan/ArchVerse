#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

const VALID_ROLES = new Set(["learner", "author", "reviewer", "admin"]);

function printUsage() {
  console.log(
    [
      "ArchVerse Studio RBAC Role Promotion CLI",
      "",
      "Usage:",
      "  node scripts/promote-studio-role.mjs --email <email> --role <learner|author|reviewer|admin> [--provider <sqlite|postgres>] [--db <dbPath>]",
      "",
      "Options:",
      "  --email <addr>         Registered learner account email (case-insensitive)",
      "  --role <role>          Target role: learner | author | reviewer | admin",
      "  --provider <provider>  Override DATABASE_PROVIDER (sqlite | postgres)",
      "  --db <path>            SQLite DB path (defaults to ARCHVERSE_DB_PATH or ./data/archverse-learning.db)",
      "  -h, --help             Show this help message",
    ].join("\n")
  );
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    return { help: true, flags: {} };
  }
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const eqIdx = token.indexOf("=");
    if (eqIdx > 2) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      continue;
    }
    const key = token.slice(2);
    const val = args[i + 1];
    if (val === undefined || val.startsWith("--")) {
      throw new Error(`Flag --${key} requires a value.`);
    }
    flags[key] = val;
    i += 1;
  }
  return { help: false, flags };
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

function resolveDbPath(explicitPath) {
  const raw = explicitPath ?? process.env.ARCHVERSE_DB_PATH;
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (trimmed === ":memory:") {
      throw new Error('CLI cannot operate on ":memory:" database.');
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

async function promoteSqliteRole({ email, role, explicitDbPath }) {
  const dbPath = resolveDbPath(explicitDbPath);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file does not exist: ${dbPath}`);
  }

  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA foreign_keys = ON;");

    const existing = db
      .prepare(
        "SELECT id, kind, role FROM learners WHERE LOWER(email) = ? LIMIT 1"
      )
      .get(email);

    if (!existing) {
      throw new Error(`No registered learner account found for email "${email}".`);
    }
    if (existing.kind !== "account") {
      throw new Error("Only registered account learners can hold Studio roles.");
    }

    const nowIso = new Date().toISOString();
    const res = db
      .prepare("UPDATE learners SET role = ?, updated_at = ? WHERE id = ?")
      .run(role, nowIso, existing.id);

    if (res.changes !== 1) {
      throw new Error(`Failed to update role for learner ${existing.id}.`);
    }

    return {
      updated: true,
      provider: "sqlite",
      learnerId: existing.id,
      previousRole: existing.role,
      newRole: role,
      updatedAtIso: nowIso,
      dbPath,
    };
  } finally {
    if (db.isOpen) {
      db.close();
    }
  }
}

async function promotePostgresRole({ email, role }) {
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
    const existingRows = await sql.unsafe(
      "SELECT id, kind, role FROM learners WHERE LOWER(email) = $1 LIMIT 1",
      [email]
    );
    const existing = existingRows[0];

    if (!existing) {
      throw new Error(`No registered learner account found for email "${email}".`);
    }
    if (existing.kind !== "account") {
      throw new Error("Only registered account learners can hold Studio roles.");
    }

    const nowIso = new Date().toISOString();
    const updatedResult = await sql.unsafe(
      "UPDATE learners SET role = $1, updated_at = $2 WHERE id = $3",
      [role, nowIso, existing.id]
    );

    if (Number(updatedResult.count ?? 0) !== 1) {
      throw new Error(`Failed to update role for learner ${existing.id}.`);
    }

    return {
      updated: true,
      provider: "postgres",
      connectionSource,
      learnerId: existing.id,
      previousRole: existing.role,
      newRole: role,
      updatedAtIso: nowIso,
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main() {
  const { help, flags } = parseArgs(process.argv);
  if (help) {
    printUsage();
    return;
  }

  const email = (flags.email ?? "").trim().toLowerCase();
  const role = (flags.role ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new Error("A valid --email address is required.");
  }
  if (!VALID_ROLES.has(role)) {
    throw new Error(
      `Invalid --role "${role}". Expected one of: learner, author, reviewer, admin.`
    );
  }

  const provider = resolveDatabaseProvider(flags.provider);
  const result =
    provider === "postgres"
      ? await promotePostgresRole({ email, role })
      : await promoteSqliteRole({
          email,
          role,
          explicitDbPath: flags.db,
        });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(`[promote-studio-role] ${sanitizeErrorMessage(error)}`);
  process.exit(1);
});
