import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { NextResponse } from "next/server";
import { z } from "zod";
import type { LearnerRole } from "@/engine/factory/factoryTypes";
import { getDatabase, withTransaction } from "./db";

export const SESSION_COOKIE_NAME = "archverse_session";
export const ANON_COOKIE_NAME = "archverse_anon";
export const MIN_SESSION_SECRET_LENGTH = 32;
export const DEFAULT_ANONYMOUS_LEARNER_MAX_AGE_DAYS = 90;

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const ANON_TTL_SECONDS = 180 * 24 * 60 * 60; // 180 days
const SCRYPT_KEY_LEN = 64;

const EPHEMERAL_SECRET_KEY = Symbol.for("archverse.learning.ephemeralSecret");
const SECRET_WARNED_KEY = Symbol.for("archverse.learning.secretWarned");

type GlobalWithAuthState = typeof globalThis & {
  [EPHEMERAL_SECRET_KEY]?: string;
  [SECRET_WARNED_KEY]?: boolean;
};

export interface LearnerProfileDTO {
  readonly id: string;
  readonly kind: "anonymous" | "account";
  readonly displayName: string;
  readonly email?: string;
  readonly role: LearnerRole;
}

export interface AuthSessionResult {
  readonly learner: LearnerProfileDTO;
  readonly sessionToken: string;
  readonly expiresAtIso: string;
}

export interface CookieStoreLike {
  get(name: string): { readonly value: string } | undefined;
}

export interface AuthOptions {
  readonly dbPath?: string;
}

export interface RegisterAccountInput {
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
}

export interface LoginWithPasswordInput {
  readonly email: string;
  readonly password: string;
}

export class AuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

export const RegisterInputSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(80).optional(),
  claimAnonymousProgress: z.boolean().optional(),
});

export const LoginInputSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

export const UpdateDisplayNameInputSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
});

export const LearnerRoleSchema = z.enum([
  "learner",
  "author",
  "reviewer",
  "admin",
]);

interface LearnerRow {
  readonly id: string;
  readonly kind: "anonymous" | "account";
  readonly email: string | null;
  readonly password_hash: string | null;
  readonly display_name: string;
  readonly role?: string | null;
}

export function isTrustedProxyEnvironment(): boolean {
  return (
    process.env.ARCHVERSE_TRUST_PROXY === "true" ||
    process.env.VERCEL === "1"
  );
}

function getSessionSecret(): string {
  const configured = process.env.ARCHVERSE_SESSION_SECRET?.trim();
  const strictRequired =
    process.env.ARCHVERSE_REQUIRE_SESSION_SECRET === "true";

  if (strictRequired) {
    if (!configured || configured.length < MIN_SESSION_SECRET_LENGTH) {
      throw new AuthError(
        `ARCHVERSE_SESSION_SECRET must be configured with at least ${MIN_SESSION_SECRET_LENGTH} characters when ARCHVERSE_REQUIRE_SESSION_SECRET=true.`,
        500,
        "MISCONFIGURED_SESSION_SECRET"
      );
    }
    return configured;
  }

  const globalObj = globalThis as GlobalWithAuthState;

  if (configured && configured.length > 0) {
    if (
      process.env.NODE_ENV === "production" &&
      configured.length < MIN_SESSION_SECRET_LENGTH &&
      !globalObj[SECRET_WARNED_KEY]
    ) {
      globalObj[SECRET_WARNED_KEY] = true;
      console.error(
        `[ArchVerse Auth] ARCHVERSE_SESSION_SECRET is shorter than ${MIN_SESSION_SECRET_LENGTH} characters in production; configure a strong random secret (>= ${MIN_SESSION_SECRET_LENGTH} characters).`
      );
    }
    return configured;
  }

  if (!globalObj[EPHEMERAL_SECRET_KEY]) {
    globalObj[EPHEMERAL_SECRET_KEY] = randomBytes(32).toString("hex");
  }
  if (!globalObj[SECRET_WARNED_KEY]) {
    globalObj[SECRET_WARNED_KEY] = true;
    const logger =
      process.env.NODE_ENV === "production" ? console.error : console.warn;
    logger(
      "[ArchVerse Auth] ARCHVERSE_SESSION_SECRET is not set; using an ephemeral per-process fallback key. Configure ARCHVERSE_SESSION_SECRET for persistent multi-restart sessions."
    );
  }
  return globalObj[EPHEMERAL_SECRET_KEY];
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashPassword(password: string): string {
  const saltHex = randomBytes(16).toString("hex");
  const derived = scryptSync(password, saltHex, SCRYPT_KEY_LEN);
  return `scrypt$${saltHex}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }

  const saltHex = parts[1];
  const hashHex = parts[2];
  if (!saltHex || !hashHex) {
    return false;
  }

  let expectedBuffer: Buffer;
  try {
    expectedBuffer = Buffer.from(hashHex, "hex");
  } catch {
    return false;
  }

  if (expectedBuffer.length !== SCRYPT_KEY_LEN) {
    return false;
  }

  const derived = scryptSync(password, saltHex, SCRYPT_KEY_LEN);
  if (derived.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(derived, expectedBuffer);
}

export function signCookieValue(payload: string): string {
  const sig = createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySignedCookieValue(signedValue: string): string | null {
  const dotIndex = signedValue.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === signedValue.length - 1) {
    return null;
  }

  const payload = signedValue.slice(0, dotIndex);
  const providedSig = signedValue.slice(dotIndex + 1);
  const expectedSig = createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }

  return timingSafeEqual(providedBuf, expectedBuf) ? payload : null;
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function normalizeLearnerRole(role?: string | null): LearnerRole {
  const parsed = LearnerRoleSchema.safeParse(role);
  return parsed.success ? parsed.data : "learner";
}

function resolveBootstrapRoleForEmail(email: string): LearnerRole {
  const raw = process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS?.trim();
  if (!raw) {
    return "learner";
  }
  const normalized = normalizeEmail(email);
  const allowedEmails = raw
    .split(",")
    .map((entry) => normalizeEmail(entry))
    .filter((entry) => entry.length > 0);
  return allowedEmails.includes(normalized) ? "reviewer" : "learner";
}

function toLearnerProfileDTO(row: LearnerRow): LearnerProfileDTO {
  return {
    id: row.id,
    kind: row.kind,
    displayName: row.display_name,
    ...(row.kind === "account" && row.email ? { email: row.email } : {}),
    role: normalizeLearnerRole(row.role),
  };
}

function isHttpsRequest(request?: Request): boolean {
  if (!request) {
    return false;
  }
  if (isTrustedProxyEnvironment()) {
    const forwardedProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto) {
      return forwardedProto === "https";
    }
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

const DUMMY_PASSWORD_HASH = hashPassword(
  "archverse-constant-time-dummy-password"
);

export function pruneExpiredOrRevokedSessions(
  db: ReturnType<typeof getDatabase>,
  nowIso: string
): number {
  const result = db
    .prepare(
      `DELETE FROM sessions
       WHERE expires_at <= ? OR revoked_at IS NOT NULL`
    )
    .run(nowIso);
  return Number(result.changes ?? 0);
}

/**
 * Prunes abandoned anonymous guest learner rows (and cascaded child progress)
 * whose last recorded activity is older than `maxAgeDays` (default 90 days).
 */
export function pruneStaleAnonymousLearners(
  db: ReturnType<typeof getDatabase>,
  nowIso: string,
  maxAgeDays = DEFAULT_ANONYMOUS_LEARNER_MAX_AGE_DAYS
): number {
  const safeMaxAgeDays =
    Number.isFinite(maxAgeDays) && maxAgeDays > 0
      ? maxAgeDays
      : DEFAULT_ANONYMOUS_LEARNER_MAX_AGE_DAYS;
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) {
    return 0;
  }
  const cutoffIso = new Date(
    nowMs - safeMaxAgeDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const result = db
    .prepare(
      `DELETE FROM learners
       WHERE kind = 'anonymous'
         AND updated_at <= ?
         AND NOT EXISTS (
           SELECT 1 FROM enrollments e
           WHERE e.learner_id = learners.id AND e.last_accessed_at > ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM lesson_progress lp
           WHERE lp.learner_id = learners.id AND lp.updated_at > ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM assessment_attempts aa
           WHERE aa.learner_id = learners.id AND aa.submitted_at > ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM resume_state rs
           WHERE rs.learner_id = learners.id AND rs.updated_at > ?
         )`
    )
    .run(cutoffIso, cutoffIso, cutoffIso, cutoffIso, cutoffIso);

  return Number(result.changes ?? 0);
}

function createSessionRecord(
  learnerId: string,
  nowIso: string,
  options?: AuthOptions
): { readonly sessionToken: string; readonly expiresAtIso: string } {
  const db = getDatabase(options?.dbPath);
  pruneExpiredOrRevokedSessions(db, nowIso);
  pruneStaleAnonymousLearners(db, nowIso);
  const sessionToken = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(sessionToken);
  const sessionId = `sess_${randomUUID()}`;
  const expiresAtIso = new Date(
    Date.parse(nowIso) + SESSION_TTL_SECONDS * 1000
  ).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, learner_id, token_hash, expires_at, created_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(sessionId, learnerId, tokenHash, expiresAtIso, nowIso);

  return { sessionToken, expiresAtIso };
}

/**
 * Registers a new account learner, optionally claiming an existing anonymous
 * learner's progress inside the same SQLite transaction.
 */
export function registerAccount(
  input: RegisterAccountInput,
  options?: AuthOptions & { readonly anonymousLearnerId?: string | null }
): AuthSessionResult {
  const parsed = RegisterInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new AuthError(
      parsed.error.issues[0]?.message ?? "Invalid registration input",
      400,
      "INVALID_REGISTRATION_INPUT"
    );
  }

  const email = normalizeEmail(parsed.data.email);
  const defaultDisplayName = email.split("@")[0]?.slice(0, 80) || "Architect";
  const displayName = parsed.data.displayName ?? defaultDisplayName;
  const passwordHash = hashPassword(parsed.data.password);
  const assignedRole = resolveBootstrapRoleForEmail(email);
  const nowIso = new Date().toISOString();

  const db = getDatabase(options?.dbPath);

  return withTransaction(db, () => {
    const existingEmail = db
      .prepare("SELECT id FROM learners WHERE email = ?")
      .get(email) as { id: string } | undefined;

    if (existingEmail) {
      throw new AuthError(
        "An account with this email already exists.",
        409,
        "EMAIL_ALREADY_EXISTS"
      );
    }

    let learnerId: string | undefined;
    if (options?.anonymousLearnerId) {
      const anonRow = db
        .prepare("SELECT id, kind FROM learners WHERE id = ?")
        .get(options.anonymousLearnerId) as
        | { id: string; kind: string }
        | undefined;
      if (anonRow && anonRow.kind === "anonymous") {
        db.prepare(
          `UPDATE learners
           SET kind = 'account',
               email = ?,
               password_hash = ?,
               display_name = ?,
               role = ?,
               updated_at = ?
           WHERE id = ? AND kind = 'anonymous'`
        ).run(
          email,
          passwordHash,
          displayName,
          assignedRole,
          nowIso,
          anonRow.id
        );
        learnerId = anonRow.id;
      }
    }

    if (!learnerId) {
      learnerId = `learner_${randomUUID()}`;
      db.prepare(
        `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
         VALUES (?, 'account', ?, ?, ?, ?, ?, ?)`
      ).run(
        learnerId,
        email,
        passwordHash,
        displayName,
        assignedRole,
        nowIso,
        nowIso
      );
    }

    const row = db
      .prepare(
        `SELECT id, kind, email, password_hash, display_name, COALESCE(role, 'learner') as role
         FROM learners
         WHERE id = ?`
      )
      .get(learnerId) as LearnerRow | undefined;

    if (!row) {
      throw new AuthError("Failed to create learner account.", 500, "INTERNAL");
    }

    const { sessionToken, expiresAtIso } = createSessionRecord(
      row.id,
      nowIso,
      options
    );

    return {
      learner: toLearnerProfileDTO(row),
      sessionToken,
      expiresAtIso,
    };
  });
}

/**
 * Authenticates an account learner using scrypt + timingSafeEqual and creates
 * a server-backed session row.
 */
export function loginWithPassword(
  input: LoginWithPasswordInput,
  options?: AuthOptions
): AuthSessionResult {
  const parsed = LoginInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new AuthError(
      parsed.error.issues[0]?.message ?? "Invalid login credentials",
      400,
      "INVALID_LOGIN_INPUT"
    );
  }

  const email = normalizeEmail(parsed.data.email);
  const db = getDatabase(options?.dbPath);

  const row = db
    .prepare(
      `SELECT id, kind, email, password_hash, display_name, COALESCE(role, 'learner') as role
       FROM learners
       WHERE email = ? AND kind = 'account'`
    )
    .get(email) as LearnerRow | undefined;

  if (!row || !row.password_hash) {
    // Perform dummy scrypt verification to match timing of a real password check.
    verifyPassword(parsed.data.password, DUMMY_PASSWORD_HASH);
    throw new AuthError(
      "Invalid email or password.",
      401,
      "INVALID_CREDENTIALS"
    );
  }

  if (!verifyPassword(parsed.data.password, row.password_hash)) {
    throw new AuthError(
      "Invalid email or password.",
      401,
      "INVALID_CREDENTIALS"
    );
  }

  const nowIso = new Date().toISOString();
  const { sessionToken, expiresAtIso } = createSessionRecord(
    row.id,
    nowIso,
    options
  );

  return {
    learner: toLearnerProfileDTO(row),
    sessionToken,
    expiresAtIso,
  };
}

/**
 * Revokes the current SQLite-backed session token (if valid and active).
 */
export function logoutSession(
  cookieStoreOrToken: CookieStoreLike | string,
  options?: AuthOptions
): boolean {
  let rawToken: string | null = null;
  if (typeof cookieStoreOrToken === "string") {
    rawToken = cookieStoreOrToken;
  } else {
    const cookieVal = cookieStoreOrToken.get(SESSION_COOKIE_NAME)?.value;
    if (cookieVal) {
      rawToken = verifySignedCookieValue(cookieVal);
    }
  }

  if (!rawToken) {
    return false;
  }

  const tokenHash = hashSessionToken(rawToken);
  const db = getDatabase(options?.dbPath);
  const nowIso = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE sessions
       SET revoked_at = ?
       WHERE token_hash = ? AND revoked_at IS NULL`
    )
    .run(nowIso, tokenHash);

  pruneExpiredOrRevokedSessions(db, nowIso);
  pruneStaleAnonymousLearners(db, nowIso);

  return Number(result.changes) > 0;
}

/**
 * Updates the display name for an authenticated account learner.
 */
export function updateLearnerDisplayName(
  learnerId: string,
  displayName: string,
  options?: AuthOptions
): LearnerProfileDTO {
  const parsed = UpdateDisplayNameInputSchema.safeParse({ displayName });
  if (!parsed.success) {
    throw new AuthError(
      parsed.error.issues[0]?.message ?? "Invalid displayName",
      400,
      "INVALID_DISPLAY_NAME"
    );
  }

  const db = getDatabase(options?.dbPath);
  const nowIso = new Date().toISOString();

  const result = db
    .prepare(
      `UPDATE learners
       SET display_name = ?, updated_at = ?
       WHERE id = ? AND kind = 'account'`
    )
    .run(parsed.data.displayName, nowIso, learnerId);

  if (Number(result.changes) === 0) {
    throw new AuthError(
      "Authenticated account learner not found.",
      404,
      "LEARNER_NOT_FOUND"
    );
  }

  const row = db
    .prepare(
      `SELECT id, kind, email, password_hash, display_name, COALESCE(role, 'learner') as role
       FROM learners
       WHERE id = ?`
    )
    .get(learnerId) as LearnerRow | undefined;

  if (!row) {
    throw new AuthError("Learner not found.", 404, "LEARNER_NOT_FOUND");
  }

  return toLearnerProfileDTO(row);
}

/**
 * Server-only helper to update an account learner's RBAC role.
 */
export function updateLearnerRole(
  learnerId: string,
  role: LearnerRole,
  options?: AuthOptions
): LearnerProfileDTO {
  const parsedRole = LearnerRoleSchema.safeParse(role);
  if (!parsedRole.success) {
    throw new AuthError("Invalid learner role.", 400, "INVALID_ROLE");
  }

  const db = getDatabase(options?.dbPath);
  const nowIso = new Date().toISOString();

  const result = db
    .prepare(
      `UPDATE learners
       SET role = ?, updated_at = ?
       WHERE id = ? AND kind = 'account'`
    )
    .run(parsedRole.data, nowIso, learnerId);

  if (Number(result.changes) === 0) {
    throw new AuthError(
      "Authenticated account learner not found.",
      404,
      "LEARNER_NOT_FOUND"
    );
  }

  const row = db
    .prepare(
      `SELECT id, kind, email, password_hash, display_name, COALESCE(role, 'learner') as role
       FROM learners
       WHERE id = ?`
    )
    .get(learnerId) as LearnerRow | undefined;

  if (!row) {
    throw new AuthError("Learner not found.", 404, "LEARNER_NOT_FOUND");
  }

  return toLearnerProfileDTO(row);
}

/**
 * Resolves the active learner from `archverse_session` (backed by SQLite
 * `sessions`) or `archverse_anon` (referencing an `anonymous` learner row).
 * Returns `null` if no valid session or anonymous learner cookie exists.
 */
export function resolveCurrentLearner(
  cookieStore: CookieStoreLike,
  options?: AuthOptions
): LearnerProfileDTO | null {
  const db = getDatabase(options?.dbPath);

  const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (sessionCookie) {
    const rawToken = verifySignedCookieValue(sessionCookie);
    if (rawToken) {
      const tokenHash = hashSessionToken(rawToken);
      const nowIso = new Date().toISOString();
      const row = db
        .prepare(
          `SELECT l.id, l.kind, l.email, l.password_hash, l.display_name, COALESCE(l.role, 'learner') as role
           FROM sessions s
           JOIN learners l ON l.id = s.learner_id
           WHERE s.token_hash = ?
             AND s.revoked_at IS NULL
             AND s.expires_at > ?`
        )
        .get(tokenHash, nowIso) as LearnerRow | undefined;

      if (row) {
        return toLearnerProfileDTO(row);
      }
    }
  }

  const anonCookie = cookieStore.get(ANON_COOKIE_NAME)?.value;
  if (anonCookie) {
    const anonLearnerId = verifySignedCookieValue(anonCookie);
    if (anonLearnerId) {
      const row = db
        .prepare(
          `SELECT id, kind, email, password_hash, display_name, COALESCE(role, 'learner') as role
           FROM learners
           WHERE id = ? AND kind = 'anonymous'`
        )
        .get(anonLearnerId) as LearnerRow | undefined;

      if (row) {
        return toLearnerProfileDTO(row);
      }
    }
  }

  return null;
}

/**
 * Requires an authenticated registered account (rejects missing sessions and
 * anonymous guest sessions with HTTP 401).
 */
export function requireAuthenticatedAccount(
  cookieStore: CookieStoreLike,
  options?: AuthOptions
): LearnerProfileDTO {
  const learner = resolveCurrentLearner(cookieStore, options);
  if (!learner || learner.kind !== "account") {
    throw new AuthError(
      "Authentication with a registered account is required.",
      401,
      "UNAUTHORIZED"
    );
  }
  return learner;
}

/**
 * Requires an authenticated account whose role is included in `allowedRoles`.
 * Rejects unauthenticated/anonymous callers with 401 and insufficient roles with 403.
 */
export function requireStudioRole(
  cookieStore: CookieStoreLike,
  allowedRoles: readonly LearnerRole[],
  options?: AuthOptions
): LearnerProfileDTO {
  const learner = requireAuthenticatedAccount(cookieStore, options);
  if (!allowedRoles.includes(learner.role)) {
    throw new AuthError(
      "Insufficient permissions for this studio action.",
      403,
      "FORBIDDEN"
    );
  }
  return learner;
}

/**
 * Resolves the active learner for a write operation, or creates a fresh
 * persisted `"anonymous"` learner row if none exists.
 */
export function getOrCreateLearnerForWrite(
  cookieStore: CookieStoreLike,
  options?: AuthOptions
): { readonly learner: LearnerProfileDTO; readonly isNewAnonymous: boolean } {
  const existing = resolveCurrentLearner(cookieStore, options);
  const db = getDatabase(options?.dbPath);
  const nowIso = new Date().toISOString();

  if (existing) {
    if (existing.kind === "anonymous") {
      db.prepare(
        `UPDATE learners
         SET updated_at = ?
         WHERE id = ? AND kind = 'anonymous'`
      ).run(nowIso, existing.id);
    }
    return { learner: existing, isNewAnonymous: false };
  }

  pruneStaleAnonymousLearners(db, nowIso);
  const anonId = `anon_${randomUUID()}`;
  const displayName = "Guest Architect";

  db.prepare(
    `INSERT INTO learners (id, kind, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, 'anonymous', NULL, NULL, ?, 'learner', ?, ?)`
  ).run(anonId, displayName, nowIso, nowIso);

  return {
    learner: {
      id: anonId,
      kind: "anonymous",
      displayName,
      role: "learner",
    },
    isNewAnonymous: true,
  };
}

/**
 * Attaches an HttpOnly, SameSite=Lax HMAC-signed auth or anonymous cookie
 * onto a Next.js response.
 */
export function attachAuthCookie(
  response: NextResponse,
  kind: "session" | "anon",
  rawValue: string,
  request?: Request
): void {
  const secure = isHttpsRequest(request);
  const signed = signCookieValue(rawValue);

  if (kind === "session") {
    response.cookies.set(SESSION_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure,
      maxAge: SESSION_TTL_SECONDS,
    });
    // Account session supersedes any lingering anonymous cookie.
    response.cookies.set(ANON_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure,
      maxAge: 0,
      expires: new Date(0),
    });
    return;
  }

  response.cookies.set(ANON_COOKIE_NAME, signed, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: ANON_TTL_SECONDS,
  });
}

/**
 * Clears both `archverse_session` and `archverse_anon` cookies.
 */
export function clearAuthCookies(
  response: NextResponse,
  request?: Request
): void {
  const secure = isHttpsRequest(request);
  const expired = new Date(0);

  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
    expires: expired,
  });

  response.cookies.set(ANON_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
    expires: expired,
  });
}

function getAllowedOrigins(request: Request): Set<string> {
  const allowed = new Set<string>();
  let fallbackProtocol = "http";

  try {
    const parsedUrl = new URL(request.url);
    allowed.add(parsedUrl.origin);
    fallbackProtocol = parsedUrl.protocol.replace(":", "") || "http";
  } catch {
    // Ignore unparseable request.url
  }

  const forwardedProto = isTrustedProxyEnvironment()
    ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
      fallbackProtocol
    : fallbackProtocol;

  const host = request.headers.get("host")?.trim();
  if (host) {
    allowed.add(`${forwardedProto}://${host}`);
  }

  if (isTrustedProxyEnvironment()) {
    const forwardedHost = request.headers
      .get("x-forwarded-host")
      ?.split(",")[0]
      ?.trim();
    if (forwardedHost) {
      allowed.add(`${forwardedProto}://${forwardedHost}`);
    }
  }

  return allowed;
}

/**
 * Enforces same-origin protection on state-changing API routes.
 * Rejects cross-origin `Origin`, `Referer`, or `Sec-Fetch-Site: cross-site`
 * requests with HTTP 403.
 */
export function assertSameOrigin(request: Request): void {
  const secFetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();
  if (secFetchSite === "cross-site") {
    throw new AuthError(
      "Cross-origin request rejected.",
      403,
      "INVALID_ORIGIN"
    );
  }

  const allowedOrigins = getAllowedOrigins(request);
  const originHeader = request.headers.get("origin")?.trim();

  if (originHeader !== undefined) {
    if (originHeader === "null" || originHeader.length === 0) {
      throw new AuthError(
        "Cross-origin request rejected.",
        403,
        "INVALID_ORIGIN"
      );
    }
    let parsedOrigin: string;
    try {
      parsedOrigin = new URL(originHeader).origin;
    } catch {
      throw new AuthError(
        "Cross-origin request rejected.",
        403,
        "INVALID_ORIGIN"
      );
    }
    if (!allowedOrigins.has(parsedOrigin)) {
      throw new AuthError(
        "Cross-origin request rejected.",
        403,
        "INVALID_ORIGIN"
      );
    }
    return;
  }

  const refererHeader = request.headers.get("referer")?.trim();
  if (refererHeader) {
    let parsedRefererOrigin: string;
    try {
      parsedRefererOrigin = new URL(refererHeader).origin;
    } catch {
      throw new AuthError(
        "Cross-origin request rejected.",
        403,
        "INVALID_ORIGIN"
      );
    }
    if (!allowedOrigins.has(parsedRefererOrigin)) {
      throw new AuthError(
        "Cross-origin request rejected.",
        403,
        "INVALID_ORIGIN"
      );
    }
  }
}
