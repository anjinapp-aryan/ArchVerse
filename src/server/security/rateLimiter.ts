const RATE_LIMITER_STORE_KEY = Symbol.for(
  "archverse.security.slidingWindowStore"
);

export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_AUTH_RATE_LIMIT_MAX = 25;
export const DEFAULT_LEARNING_WRITE_RATE_LIMIT_MAX = 120;
export const DEFAULT_FACTORY_MUTATION_RATE_LIMIT_MAX = 30;

const MAX_TRACKED_BUCKETS = 5_000;
const SAFE_IP_PATTERN = /^[A-Za-z0-9.:[\]-]{1,64}$/;

interface RateLimitBucket {
  timestamps: number[];
  lastSeenMs: number;
}

type GlobalWithRateLimiter = typeof globalThis & {
  [RATE_LIMITER_STORE_KEY]?: Map<string, RateLimitBucket>;
};

export interface RateLimitCheckInput {
  readonly scope: string;
  readonly key: string;
  readonly maxRequests: number;
  readonly windowMs?: number;
  readonly nowMs?: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly limit: number;
  readonly resetAtMs: number;
  readonly retryAfterSec: number;
}

export interface RequestRateLimitOptions {
  readonly scope: string;
  readonly maxRequests: number;
  readonly windowMs?: number;
  readonly keySuffix?: string;
  readonly nowMs?: number;
}

/**
 * Typed HTTP 429 error thrown when a sliding-window rate limit is exceeded.
 */
export class RateLimitError extends Error {
  readonly status = 429;
  readonly code = "RATE_LIMITED";
  readonly retryAfterSec: number;
  readonly scope: string;
  readonly limit: number;

  constructor(
    retryAfterSec: number,
    options?: {
      readonly message?: string;
      readonly scope?: string;
      readonly limit?: number;
    }
  ) {
    super(
      options?.message ??
        "Too many requests. Please slow down and try again shortly."
    );
    this.name = "RateLimitError";
    this.retryAfterSec = Math.max(1, Math.trunc(retryAfterSec));
    this.scope = options?.scope ?? "default";
    this.limit = options?.limit ?? 0;
  }
}

function getBucketStore(): Map<string, RateLimitBucket> {
  const globalObj = globalThis as GlobalWithRateLimiter;
  if (!globalObj[RATE_LIMITER_STORE_KEY]) {
    globalObj[RATE_LIMITER_STORE_KEY] = new Map<string, RateLimitBucket>();
  }
  return globalObj[RATE_LIMITER_STORE_KEY];
}

function isTrustedProxyEnv(): boolean {
  return (
    process.env.ARCHVERSE_TRUST_PROXY === "true" ||
    process.env.VERCEL === "1"
  );
}

function parsePositiveIntEnv(
  rawValue: string | undefined,
  fallback: number
): number {
  if (!rawValue) {
    return fallback;
  }
  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return parsed;
}

/**
 * Returns the configured sliding-window limit for authentication mutation routes.
 */
export function getAuthRateLimitMax(): number {
  return parsePositiveIntEnv(
    process.env.ARCHVERSE_RATE_LIMIT_AUTH_MAX,
    DEFAULT_AUTH_RATE_LIMIT_MAX
  );
}

/**
 * Returns the configured sliding-window limit for learning mutation routes.
 */
export function getLearningRateLimitMax(): number {
  return parsePositiveIntEnv(
    process.env.ARCHVERSE_RATE_LIMIT_LEARNING_MAX,
    DEFAULT_LEARNING_WRITE_RATE_LIMIT_MAX
  );
}

/**
 * Returns the configured sliding-window limit for Content Studio / Factory mutation routes.
 */
export function getFactoryMutationRateLimitMax(): number {
  return parsePositiveIntEnv(
    process.env.ARCHVERSE_RATE_LIMIT_FACTORY_MAX,
    DEFAULT_FACTORY_MUTATION_RATE_LIMIT_MAX
  );
}

/**
 * Extracts a client IP key from `request`.
 *
 * Security invariant: proxy headers are ONLY honored when
 * `ARCHVERSE_TRUST_PROXY === "true"` or `process.env.VERCEL === "1"`.
 * Edge-set single-value headers (`fly-client-ip`, `cf-connecting-ip`) take
 * precedence over client-appendable `x-forwarded-for`.
 */
export function extractClientIp(request: Request): string {
  if (!isTrustedProxyEnv()) {
    return "local";
  }

  const flyClientIp = request.headers.get("fly-client-ip")?.trim();
  if (flyClientIp && SAFE_IP_PATTERN.test(flyClientIp)) {
    return flyClientIp;
  }

  const cfConnectingIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfConnectingIp && SAFE_IP_PATTERN.test(cfConnectingIp)) {
    return cfConnectingIp;
  }

  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(",")[0]?.trim();
    if (firstIp && SAFE_IP_PATTERN.test(firstIp)) {
      return firstIp;
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && SAFE_IP_PATTERN.test(realIp)) {
    return realIp;
  }

  return "local";
}

function pruneIdleBucketsIfNeeded(
  store: Map<string, RateLimitBucket>,
  nowMs: number,
  windowMs: number
): void {
  if (store.size < MAX_TRACKED_BUCKETS) {
    return;
  }
  const staleThreshold = nowMs - windowMs;
  for (const [bucketKey, bucket] of store.entries()) {
    if (bucket.lastSeenMs <= staleThreshold) {
      store.delete(bucketKey);
    }
  }
  // If still above cap under extreme cardinality, evict oldest entries.
  if (store.size >= MAX_TRACKED_BUCKETS) {
    const toRemove = store.size - Math.floor(MAX_TRACKED_BUCKETS * 0.75);
    let removed = 0;
    for (const bucketKey of store.keys()) {
      store.delete(bucketKey);
      removed += 1;
      if (removed >= toRemove) {
        break;
      }
    }
  }
}

/**
 * Deterministic in-memory sliding-window rate limit check.
 * Records the attempt when allowed and computes `Retry-After` when rejected.
 */
export function checkRateLimit(input: RateLimitCheckInput): RateLimitDecision {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs =
    input.windowMs && input.windowMs > 0
      ? input.windowMs
      : DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxRequests = Math.max(1, Math.trunc(input.maxRequests));
  const bucketKey = `${input.scope}:${input.key}`;

  const store = getBucketStore();
  pruneIdleBucketsIfNeeded(store, nowMs, windowMs);

  let bucket = store.get(bucketKey);
  if (bucket) {
    // Refresh Map insertion order so eviction behaves as LRU.
    store.delete(bucketKey);
    store.set(bucketKey, bucket);
  } else {
    bucket = { timestamps: [], lastSeenMs: nowMs };
    store.set(bucketKey, bucket);
  }

  const cutoffMs = nowMs - windowMs;
  while (bucket.timestamps.length > 0 && bucket.timestamps[0]! <= cutoffMs) {
    bucket.timestamps.shift();
  }
  bucket.lastSeenMs = nowMs;

  if (bucket.timestamps.length >= maxRequests) {
    const oldestTs = bucket.timestamps[0] ?? nowMs;
    const resetAtMs = oldestTs + windowMs;
    const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
    return {
      allowed: false,
      remaining: 0,
      limit: maxRequests,
      resetAtMs,
      retryAfterSec,
    };
  }

  bucket.timestamps.push(nowMs);
  const resetAtMs = (bucket.timestamps[0] ?? nowMs) + windowMs;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - bucket.timestamps.length),
    limit: maxRequests,
    resetAtMs,
    retryAfterSec: 0,
  };
}

/**
 * Checks a sliding-window rate limit and throws `RateLimitError` (HTTP 429)
 * when the limit is exceeded.
 */
export function enforceRateLimit(
  input: RateLimitCheckInput
): RateLimitDecision {
  const decision = checkRateLimit(input);
  if (!decision.allowed) {
    throw new RateLimitError(decision.retryAfterSec, {
      scope: input.scope,
      limit: decision.limit,
    });
  }
  return decision;
}

/**
 * Applies sliding-window rate limiting to an incoming HTTP `Request` keyed by
 * the resolved client IP (and optional `keySuffix`).
 */
export function enforceRequestRateLimit(
  request: Request,
  options: RequestRateLimitOptions
): RateLimitDecision {
  const clientIp = extractClientIp(request);
  const key = options.keySuffix
    ? `${clientIp}:${options.keySuffix}`
    : clientIp;
  return enforceRateLimit({
    scope: options.scope,
    key,
    maxRequests: options.maxRequests,
    windowMs: options.windowMs,
    nowMs: options.nowMs,
  });
}

/**
 * Clears all in-memory sliding-window rate limiter buckets (for tests).
 */
export function resetRateLimiterForTests(): void {
  const globalObj = globalThis as GlobalWithRateLimiter;
  globalObj[RATE_LIMITER_STORE_KEY]?.clear();
}
