/**
 * Converts positional `?` SQL placeholders into PostgreSQL `$1, $2, ...`
 * parameters while ignoring `?` inside single-quoted string literals or
 * SQL comments (`-- ...`, `/* ... *\/`).
 */
export function translateSqlitePlaceholdersToPostgres(sql: string): string {
  let out = "";
  let paramIndex = 0;
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i]!;

    // Single-quoted SQL string literal (handles '' escapes)
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < len) {
        const inner = sql[i]!;
        out += inner;
        i += 1;
        if (inner === "'") {
          if (i < len && sql[i] === "'") {
            out += sql[i]!;
            i += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < len) {
        const inner = sql[i]!;
        out += inner;
        i += 1;
        if (inner === '"') {
          if (i < len && sql[i] === '"') {
            out += sql[i]!;
            i += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Line comment
    if (ch === "-" && i + 1 < len && sql[i + 1] === "-") {
      while (i < len && sql[i] !== "\n") {
        out += sql[i]!;
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && i + 1 < len && sql[i + 1] === "*") {
      out += "/*";
      i += 2;
      while (i < len) {
        if (sql[i] === "*" && i + 1 < len && sql[i + 1] === "/") {
          out += "*/";
          i += 2;
          break;
        }
        out += sql[i]!;
        i += 1;
      }
      continue;
    }

    if (ch === "?") {
      paramIndex += 1;
      out += `$${paramIndex}`;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Safely parses a JSON column returned either as a JSON string (SQLite / TEXT)
 * or an already-deserialized JS object (PostgreSQL JSONB).
 */
export function parseJsonValue<T>(raw: unknown, columnLabel: string): T {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch (error) {
      throw new Error(
        `Failed to parse JSON column "${columnLabel}": ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  if (raw !== null && raw !== undefined) {
    return raw as T;
  }
  throw new Error(`Unexpected null/undefined JSON column "${columnLabel}".`);
}

/**
 * Normalizes ISO-8601 strings (SQLite) and `Date` instances (Postgres TIMESTAMPTZ)
 * into canonical ISO-8601 UTC strings.
 */
export function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "string") {
    return value;
  }
  throw new Error(`Expected timestamp string or Date, got ${typeof value}`);
}

export function toNullableIsoTimestamp(value: unknown): string | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return toIsoTimestamp(value);
}

/**
 * Masks credentials inside a PostgreSQL connection URL for safe logs/diagnostics.
 */
export function redactDatabaseUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) {
      parsed.password = "***";
    }
    if (parsed.username) {
      parsed.username = "***";
    }
    return parsed.toString();
  } catch {
    return "postgres://[configured]";
  }
}
