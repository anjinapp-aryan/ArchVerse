import { randomUUID } from "node:crypto";

export type LogLevel = "info" | "warn" | "error";

export interface LogMetadata {
  readonly requestId?: string;
  readonly route?: string;
  readonly durationMs?: number;
  readonly [key: string]: unknown;
}

export interface StructuredLogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly event: string;
  readonly requestId: string | null;
  readonly route: string | null;
  readonly durationMs: number | null;
  readonly [key: string]: unknown;
}

export interface RequestLoggerContext {
  readonly request?: Request;
  readonly requestId?: string;
  readonly route?: string;
  readonly method?: string;
}

export interface RequestLogger {
  readonly requestId: string;
  readonly route: string;
  readonly method: string | null;
  elapsedMs(): number;
  info(event: string, metadata?: LogMetadata): StructuredLogEntry;
  warn(event: string, metadata?: LogMetadata): StructuredLogEntry;
  error(event: string, metadata?: LogMetadata): StructuredLogEntry;
}

const MAX_SANITIZE_DEPTH = 10;
const MAX_REQUEST_ID_LENGTH = 128;
const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

const RUNTIME_SECRET_ENV_KEYS = [
  "GEMINI_API_KEY",
  "OPENAI_COMPAT_API_KEY",
  "ARCHVERSE_SESSION_SECRET",
] as const;

const EXACT_SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "passphrase",
  "pwd",
  "currentpassword",
  "newpassword",
  "oldpassword",
  "secret",
  "sessionsecret",
  "archversesessionsecret",
  "signingkey",
  "privatekey",
  "clientsecret",
  "token",
  "sessiontoken",
  "tokenhash",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "authtoken",
  "bearertoken",
  "csrftoken",
  "rawtoken",
  "apikey",
  "geminiapikey",
  "openaicompatapikey",
  "xgoogapikey",
  "authorization",
  "authheader",
  "cookie",
  "cookies",
  "setcookie",
  "archversesession",
  "archverseanon",
  "credential",
  "credentials",
  "email",
  "emails",
  "useremail",
  "learneremail",
  "contactemail",
  "bootstrapemails",
  "archversestudiobootstrapemails",
  "correctoptionids",
  "explanation",
  "explanations",
  "correctanswer",
  "correctanswers",
  "answerkey",
]);

function normalizeKeyForSensitivity(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Returns `true` when an object key represents credentials, secrets, PII, or
 * graded assessment answer keys that must never appear in logs.
 */
export function isSensitiveLogKey(key: string): boolean {
  const normalized = normalizeKeyForSensitivity(key);
  if (!normalized) {
    return false;
  }
  if (EXACT_SENSITIVE_KEYS.has(normalized)) {
    return true;
  }
  if (
    normalized.includes("password") ||
    normalized.includes("passphrase") ||
    normalized.includes("apikey") ||
    normalized.includes("authorization") ||
    normalized.includes("correctoptionid") ||
    normalized.includes("bootstrapemail")
  ) {
    return true;
  }
  return (
    normalized.endsWith("secret") ||
    normalized.endsWith("token") ||
    normalized.endsWith("tokenhash") ||
    normalized.endsWith("cookie") ||
    normalized.endsWith("cookies") ||
    normalized.endsWith("email") ||
    normalized.endsWith("emails")
  );
}

/**
 * Redacts bearer tokens, API keys, auth headers, query secrets, scrypt hashes,
 * email addresses, and configured runtime secret values from a string.
 */
export function redactSensitiveString(raw: string): string {
  let sanitized = raw
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]")
    .replace(
      /\b(x-goog-api-key|authorization|cookie|set-cookie)\s*[:=]\s*[^\r\n;]+/gi,
      "$1=[REDACTED]"
    )
    .replace(
      /([?&](?:api_?key|key|token|secret|password)=)[^&\s]+/gi,
      "$1[REDACTED]"
    )
    .replace(/\bAIza[0-9A-Za-z_-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\b(?:sk|gsk|ork)-[0-9A-Za-z_-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\bscrypt\$[0-9a-f]+\$[0-9a-f]+\b/gi, "[REDACTED_HASH]")
    .replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      "[REDACTED_EMAIL]"
    );

  for (const envKey of RUNTIME_SECRET_ENV_KEYS) {
    const envVal = process.env[envKey]?.trim();
    if (envVal && envVal.length >= 4) {
      sanitized = sanitized.split(envVal).join("[REDACTED]");
    }
  }

  const bootstrapEmails = process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS?.trim();
  if (bootstrapEmails) {
    for (const entry of bootstrapEmails.split(",")) {
      const trimmed = entry.trim();
      if (trimmed && trimmed.length >= 3) {
        sanitized = sanitized.split(trimmed).join("[REDACTED_EMAIL]");
      }
    }
  }

  return sanitized;
}

function sanitizeLogValueInternal(
  value: unknown,
  depth: number,
  seen: WeakSet<object>
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactSensitiveString(value);
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "symbol" || typeof value === "function") {
    return undefined;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (value instanceof Error) {
    const errObj: Record<string, unknown> = {
      name: redactSensitiveString(value.name),
      message: redactSensitiveString(value.message),
    };
    const maybeCode = (value as { code?: unknown }).code;
    if (typeof maybeCode === "string" || typeof maybeCode === "number") {
      errObj.code =
        typeof maybeCode === "string"
          ? redactSensitiveString(maybeCode)
          : maybeCode;
    }
    const maybeStatus = (value as { status?: unknown }).status;
    if (typeof maybeStatus === "number" && Number.isFinite(maybeStatus)) {
      errObj.status = maybeStatus;
    }
    return errObj;
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return "[Truncated]";
  }
  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);

    if (typeof Headers !== "undefined" && value instanceof Headers) {
      const sanitizedHeaders: Record<string, unknown> = {};
      value.forEach((headerValue, headerKey) => {
        sanitizedHeaders[headerKey] = isSensitiveLogKey(headerKey)
          ? "[REDACTED]"
          : redactSensitiveString(headerValue);
      });
      return sanitizedHeaders;
    }

    if (Array.isArray(value)) {
      return value.map((item) =>
        sanitizeLogValueInternal(item, depth + 1, seen)
      );
    }

    if (value instanceof Set) {
      return Array.from(value).map((item) =>
        sanitizeLogValueInternal(item, depth + 1, seen)
      );
    }

    if (value instanceof Map) {
      const mapped: Record<string, unknown> = {};
      for (const [k, v] of value.entries()) {
        const keyStr = String(k);
        mapped[keyStr] = isSensitiveLogKey(keyStr)
          ? "[REDACTED]"
          : sanitizeLogValueInternal(v, depth + 1, seen);
      }
      return mapped;
    }

    const sanitizedObj: Record<string, unknown> = {};
    for (const [key, entryVal] of Object.entries(value)) {
      if (isSensitiveLogKey(key)) {
        sanitizedObj[key] = "[REDACTED]";
        continue;
      }
      const cleaned = sanitizeLogValueInternal(entryVal, depth + 1, seen);
      if (cleaned !== undefined) {
        sanitizedObj[key] = cleaned;
      }
    }
    return sanitizedObj;
  }

  return String(value);
}

/**
 * Recursively sanitizes any log metadata payload, redacting sensitive keys,
 * secrets, PII, and graded assessment answers while guarding against cycles.
 */
export function sanitizeLogData<T>(value: T): unknown {
  return sanitizeLogValueInternal(value, 0, new WeakSet<object>());
}

function extractSafePathname(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0] || "/";
  }
}

/**
 * Extracts a safe `x-request-id` header from a request or generates a new
 * `req_<uuid>` identifier if missing or malformed.
 */
export function getOrCreateRequestId(
  request?: Request | Headers | null
): string {
  const headers =
    request instanceof Headers
      ? request
      : request && "headers" in request
        ? request.headers
        : null;

  const incoming = headers?.get("x-request-id")?.trim();
  if (
    incoming &&
    incoming.length <= MAX_REQUEST_ID_LENGTH &&
    SAFE_REQUEST_ID_PATTERN.test(incoming)
  ) {
    return incoming;
  }

  return `req_${randomUUID()}`;
}

function emitStructuredLog(
  level: LogLevel,
  event: string,
  metadata?: LogMetadata
): StructuredLogEntry {
  const sanitizedRaw = metadata
    ? (sanitizeLogData(metadata) as Record<string, unknown>)
    : {};

  const {
    requestId: metaRequestId,
    route: metaRoute,
    durationMs: metaDurationMs,
    timestamp: _ignoredTimestamp,
    level: _ignoredLevel,
    event: _ignoredEvent,
    ...restMetadata
  } = sanitizedRaw;

  const entry: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    event: redactSensitiveString(event),
    requestId:
      typeof metaRequestId === "string" && metaRequestId.length > 0
        ? metaRequestId
        : null,
    route:
      typeof metaRoute === "string" && metaRoute.length > 0 ? metaRoute : null,
    durationMs:
      typeof metaDurationMs === "number" && Number.isFinite(metaDurationMs)
        ? Math.round(metaDurationMs * 100) / 100
        : null,
    ...restMetadata,
  };

  const serialized = JSON.stringify(entry);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }

  return entry;
}

/**
 * Emits a structured JSON `info` log line with deep secret/PII redaction.
 */
export function logInfo(
  event: string,
  metadata?: LogMetadata
): StructuredLogEntry {
  return emitStructuredLog("info", event, metadata);
}

/**
 * Emits a structured JSON `warn` log line with deep secret/PII redaction.
 */
export function logWarn(
  event: string,
  metadata?: LogMetadata
): StructuredLogEntry {
  return emitStructuredLog("warn", event, metadata);
}

/**
 * Emits a structured JSON `error` log line with deep secret/PII redaction.
 */
export function logError(
  event: string,
  metadata?: LogMetadata
): StructuredLogEntry {
  return emitStructuredLog("error", event, metadata);
}

function isRequestLike(
  input: Request | RequestLoggerContext
): input is Request {
  return (
    typeof Request !== "undefined" &&
    (input instanceof Request ||
      ("headers" in input && "url" in input && "method" in input))
  );
}

/**
 * Creates a request-scoped structured logger that attaches `requestId`,
 * `route`, `method`, and elapsed `durationMs` automatically to each log event.
 */
export function createRequestLogger(
  requestOrContext: Request | RequestLoggerContext,
  explicitRoute?: string
): RequestLogger {
  const startedAt = performance.now();
  let requestId: string;
  let route: string;
  let method: string | null = null;

  if (isRequestLike(requestOrContext)) {
    requestId = getOrCreateRequestId(requestOrContext);
    route = explicitRoute ?? extractSafePathname(requestOrContext.url);
    method = requestOrContext.method;
  } else {
    requestId =
      requestOrContext.requestId ??
      getOrCreateRequestId(requestOrContext.request);
    route =
      explicitRoute ??
      requestOrContext.route ??
      (requestOrContext.request
        ? extractSafePathname(requestOrContext.request.url)
        : "/");
    method =
      requestOrContext.method ?? requestOrContext.request?.method ?? null;
  }

  const elapsedMs = (): number =>
    Math.round((performance.now() - startedAt) * 100) / 100;

  const enrichMetadata = (metadata?: LogMetadata): LogMetadata => ({
    ...(method ? { method } : {}),
    ...metadata,
    requestId: metadata?.requestId ?? requestId,
    route: metadata?.route ?? route,
    durationMs: metadata?.durationMs ?? elapsedMs(),
  });

  return {
    requestId,
    route,
    method,
    elapsedMs,
    info(event: string, metadata?: LogMetadata) {
      return logInfo(event, enrichMetadata(metadata));
    },
    warn(event: string, metadata?: LogMetadata) {
      return logWarn(event, enrichMetadata(metadata));
    },
    error(event: string, metadata?: LogMetadata) {
      return logError(event, enrichMetadata(metadata));
    },
  };
}
