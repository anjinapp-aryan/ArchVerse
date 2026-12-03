#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const VALID_ROLES = new Set(["learner", "author", "reviewer", "admin"]);

function printUsage() {
  console.log(
    [
      "ArchVerse Studio RBAC Role Promotion CLI",
      "",
      "Usage:",
      "  node scripts/promote-studio-role.mjs --email <email> --role <learner|author|reviewer|admin> [--db <dbPath>]",
      "",
      "Options:",
      "  --email <addr>   Registered learner account email (case-insensitive)",
      "  --role <role>    Target role: learner | author | reviewer | admin",
      "  --db <path>      SQLite DB path (defaults to ARCHVERSE_DB_PATH or ./data/archverse-learning.db)",
      "  -h, --help       Show this help message",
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

function main() {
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

  const dbPath = resolveDbPath(flags.db);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file does not exist: ${dbPath}`);
  }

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

    console.log(
      JSON.stringify(
        {
          updated: true,
          learnerId: existing.id,
          previousRole: existing.role,
          newRole: role,
          updatedAtIso: nowIso,
          dbPath,
        },
        null,
        2
      )
    );
  } finally {
    if (db.isOpen) {
      db.close();
    }
  }
}

try {
  main();
} catch (error) {
  console.error(
    `[promote-studio-role] ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
