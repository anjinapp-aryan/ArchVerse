const METRICS_STORE_KEY = Symbol.for("archverse.observability.metrics");

export interface HttpRequestMetricInput {
  readonly route: string;
  readonly method?: string;
  readonly status: number;
  readonly durationMs: number;
}

export interface AuthFailureMetricInput {
  readonly reason?: string;
  readonly route?: string;
}

export interface RateLimitHitMetricInput {
  readonly scope?: string;
  readonly route?: string;
}

export interface AiProviderCallMetricInput {
  readonly providerId: string;
  readonly modelId?: string;
  readonly durationMs: number;
  readonly success: boolean;
  readonly errorCode?: string;
}

export interface FactoryJobOutcomeMetricInput {
  readonly status: string;
  readonly providerId?: string;
  readonly durationMs?: number;
}

export interface RouteMetricsSnapshot {
  readonly count: number;
  readonly errorCount: number;
  readonly status2xx: number;
  readonly status3xx: number;
  readonly status4xx: number;
  readonly status5xx: number;
  readonly avgDurationMs: number;
  readonly maxDurationMs: number;
}

export interface ProviderMetricsSnapshot {
  readonly count: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly avgDurationMs: number;
  readonly errorCodes: Readonly<Record<string, number>>;
}

export interface OperationalMetricsSnapshot {
  readonly startedAtIso: string;
  readonly collectedAtIso: string;
  readonly uptimeSec: number;
  readonly http: {
    readonly totalRequests: number;
    readonly status2xx: number;
    readonly status3xx: number;
    readonly status4xx: number;
    readonly status5xx: number;
    readonly avgDurationMs: number;
    readonly byRoute: Readonly<Record<string, RouteMetricsSnapshot>>;
  };
  readonly authFailures: {
    readonly total: number;
    readonly byReason: Readonly<Record<string, number>>;
  };
  readonly rateLimitHits: {
    readonly total: number;
    readonly byScope: Readonly<Record<string, number>>;
  };
  readonly aiProviderCalls: {
    readonly total: number;
    readonly succeeded: number;
    readonly failed: number;
    readonly avgDurationMs: number;
    readonly byProvider: Readonly<Record<string, ProviderMetricsSnapshot>>;
  };
  readonly factoryJobs: {
    readonly total: number;
    readonly byStatus: Readonly<Record<string, number>>;
    readonly avgDurationMs: number;
  };
}

interface MutableRouteStats {
  count: number;
  errorCount: number;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
  totalDurationMs: number;
  maxDurationMs: number;
}

interface MutableProviderStats {
  count: number;
  succeeded: number;
  failed: number;
  totalDurationMs: number;
  errorCodes: Map<string, number>;
}

interface MutableMetricsStore {
  startedAtIso: string;
  startedAtMs: number;
  httpTotal: number;
  httpStatus2xx: number;
  httpStatus3xx: number;
  httpStatus4xx: number;
  httpStatus5xx: number;
  httpTotalDurationMs: number;
  httpByRoute: Map<string, MutableRouteStats>;
  authFailuresTotal: number;
  authFailuresByReason: Map<string, number>;
  rateLimitHitsTotal: number;
  rateLimitHitsByScope: Map<string, number>;
  aiCallsTotal: number;
  aiCallsSucceeded: number;
  aiCallsFailed: number;
  aiCallsTotalDurationMs: number;
  aiByProvider: Map<string, MutableProviderStats>;
  factoryJobsTotal: number;
  factoryJobsByStatus: Map<string, number>;
  factoryJobsWithDurationCount: number;
  factoryJobsTotalDurationMs: number;
}

type GlobalWithMetrics = typeof globalThis & {
  [METRICS_STORE_KEY]?: MutableMetricsStore;
};

function createEmptyStore(): MutableMetricsStore {
  const nowMs = Date.now();
  return {
    startedAtIso: new Date(nowMs).toISOString(),
    startedAtMs: nowMs,
    httpTotal: 0,
    httpStatus2xx: 0,
    httpStatus3xx: 0,
    httpStatus4xx: 0,
    httpStatus5xx: 0,
    httpTotalDurationMs: 0,
    httpByRoute: new Map(),
    authFailuresTotal: 0,
    authFailuresByReason: new Map(),
    rateLimitHitsTotal: 0,
    rateLimitHitsByScope: new Map(),
    aiCallsTotal: 0,
    aiCallsSucceeded: 0,
    aiCallsFailed: 0,
    aiCallsTotalDurationMs: 0,
    aiByProvider: new Map(),
    factoryJobsTotal: 0,
    factoryJobsByStatus: new Map(),
    factoryJobsWithDurationCount: 0,
    factoryJobsTotalDurationMs: 0,
  };
}

function getMetricsStore(): MutableMetricsStore {
  const globalObj = globalThis as GlobalWithMetrics;
  if (!globalObj[METRICS_STORE_KEY]) {
    globalObj[METRICS_STORE_KEY] = createEmptyStore();
  }
  return globalObj[METRICS_STORE_KEY];
}

function sanitizeDurationMs(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return 0;
  }
  return durationMs;
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeAverage(total: number, count: number): number {
  if (count <= 0) {
    return 0;
  }
  return roundMetric(total / count);
}

function sanitizeRouteKey(route: string, method?: string): string {
  const pathOnly = route.split("?")[0]?.trim() || "/";
  const cleanMethod = method?.trim().toUpperCase();
  return cleanMethod ? `${cleanMethod} ${pathOnly}` : pathOnly;
}

function incrementMapCounter(map: Map<string, number>, key: string): void {
  const cleanKey = key.trim() || "unknown";
  map.set(cleanKey, (map.get(cleanKey) ?? 0) + 1);
}

function mapToRecord(map: Map<string, number>): Record<string, number> {
  const record: Record<string, number> = {};
  for (const [k, v] of map.entries()) {
    record[k] = v;
  }
  return record;
}

/**
 * Records an HTTP request outcome and latency into in-process telemetry.
 */
export function recordHttpRequest(input: HttpRequestMetricInput): void {
  const store = getMetricsStore();
  const durationMs = sanitizeDurationMs(input.durationMs);
  const routeKey = sanitizeRouteKey(input.route, input.method);
  const status = Number.isFinite(input.status) ? Math.trunc(input.status) : 500;

  store.httpTotal += 1;
  store.httpTotalDurationMs += durationMs;

  if (status >= 200 && status < 300) {
    store.httpStatus2xx += 1;
  } else if (status >= 300 && status < 400) {
    store.httpStatus3xx += 1;
  } else if (status >= 400 && status < 500) {
    store.httpStatus4xx += 1;
  } else if (status >= 500) {
    store.httpStatus5xx += 1;
  }

  let routeStats = store.httpByRoute.get(routeKey);
  if (!routeStats) {
    routeStats = {
      count: 0,
      errorCount: 0,
      status2xx: 0,
      status3xx: 0,
      status4xx: 0,
      status5xx: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
    };
    store.httpByRoute.set(routeKey, routeStats);
  }

  routeStats.count += 1;
  routeStats.totalDurationMs += durationMs;
  if (durationMs > routeStats.maxDurationMs) {
    routeStats.maxDurationMs = durationMs;
  }
  if (status >= 500) {
    routeStats.errorCount += 1;
    routeStats.status5xx += 1;
  } else if (status >= 400) {
    routeStats.status4xx += 1;
  } else if (status >= 300) {
    routeStats.status3xx += 1;
  } else if (status >= 200) {
    routeStats.status2xx += 1;
  }
}

/**
 * Records an authentication or authorization failure by non-sensitive reason code.
 */
export function recordAuthFailure(input: AuthFailureMetricInput = {}): void {
  const store = getMetricsStore();
  store.authFailuresTotal += 1;
  incrementMapCounter(store.authFailuresByReason, input.reason ?? "unknown");
}

/**
 * Records a rate-limit rejection by non-sensitive scope label.
 */
export function recordRateLimitHit(input: RateLimitHitMetricInput = {}): void {
  const store = getMetricsStore();
  store.rateLimitHitsTotal += 1;
  incrementMapCounter(
    store.rateLimitHitsByScope,
    input.scope ?? input.route ?? "default"
  );
}

/**
 * Records an AI content provider call outcome and latency without storing
 * prompts, outputs, credentials, or URLs.
 */
export function recordAiProviderCall(input: AiProviderCallMetricInput): void {
  const store = getMetricsStore();
  const durationMs = sanitizeDurationMs(input.durationMs);
  const providerId = input.providerId.trim() || "unknown";

  store.aiCallsTotal += 1;
  store.aiCallsTotalDurationMs += durationMs;
  if (input.success) {
    store.aiCallsSucceeded += 1;
  } else {
    store.aiCallsFailed += 1;
  }

  let providerStats = store.aiByProvider.get(providerId);
  if (!providerStats) {
    providerStats = {
      count: 0,
      succeeded: 0,
      failed: 0,
      totalDurationMs: 0,
      errorCodes: new Map(),
    };
    store.aiByProvider.set(providerId, providerStats);
  }

  providerStats.count += 1;
  providerStats.totalDurationMs += durationMs;
  if (input.success) {
    providerStats.succeeded += 1;
  } else {
    providerStats.failed += 1;
    if (input.errorCode) {
      incrementMapCounter(providerStats.errorCodes, input.errorCode);
    }
  }
}

/**
 * Records a content factory job terminal/transition outcome.
 */
export function recordFactoryJobOutcome(
  input: FactoryJobOutcomeMetricInput
): void {
  const store = getMetricsStore();
  store.factoryJobsTotal += 1;
  incrementMapCounter(store.factoryJobsByStatus, input.status);

  if (typeof input.durationMs === "number") {
    store.factoryJobsWithDurationCount += 1;
    store.factoryJobsTotalDurationMs += sanitizeDurationMs(input.durationMs);
  }
}

/**
 * Returns an immutable, non-sensitive snapshot of aggregated in-process
 * operational metrics.
 */
export function getOperationalMetricsSnapshot(): OperationalMetricsSnapshot {
  const store = getMetricsStore();
  const nowMs = Date.now();

  const byRoute: Record<string, RouteMetricsSnapshot> = {};
  for (const [routeKey, stats] of store.httpByRoute.entries()) {
    byRoute[routeKey] = {
      count: stats.count,
      errorCount: stats.errorCount,
      status2xx: stats.status2xx,
      status3xx: stats.status3xx,
      status4xx: stats.status4xx,
      status5xx: stats.status5xx,
      avgDurationMs: computeAverage(stats.totalDurationMs, stats.count),
      maxDurationMs: roundMetric(stats.maxDurationMs),
    };
  }

  const byProvider: Record<string, ProviderMetricsSnapshot> = {};
  for (const [providerId, stats] of store.aiByProvider.entries()) {
    byProvider[providerId] = {
      count: stats.count,
      succeeded: stats.succeeded,
      failed: stats.failed,
      avgDurationMs: computeAverage(stats.totalDurationMs, stats.count),
      errorCodes: mapToRecord(stats.errorCodes),
    };
  }

  return {
    startedAtIso: store.startedAtIso,
    collectedAtIso: new Date(nowMs).toISOString(),
    uptimeSec: roundMetric((nowMs - store.startedAtMs) / 1000),
    http: {
      totalRequests: store.httpTotal,
      status2xx: store.httpStatus2xx,
      status3xx: store.httpStatus3xx,
      status4xx: store.httpStatus4xx,
      status5xx: store.httpStatus5xx,
      avgDurationMs: computeAverage(store.httpTotalDurationMs, store.httpTotal),
      byRoute,
    },
    authFailures: {
      total: store.authFailuresTotal,
      byReason: mapToRecord(store.authFailuresByReason),
    },
    rateLimitHits: {
      total: store.rateLimitHitsTotal,
      byScope: mapToRecord(store.rateLimitHitsByScope),
    },
    aiProviderCalls: {
      total: store.aiCallsTotal,
      succeeded: store.aiCallsSucceeded,
      failed: store.aiCallsFailed,
      avgDurationMs: computeAverage(
        store.aiCallsTotalDurationMs,
        store.aiCallsTotal
      ),
      byProvider,
    },
    factoryJobs: {
      total: store.factoryJobsTotal,
      byStatus: mapToRecord(store.factoryJobsByStatus),
      avgDurationMs: computeAverage(
        store.factoryJobsTotalDurationMs,
        store.factoryJobsWithDurationCount
      ),
    },
  };
}

/**
 * Resets all in-process operational metrics counters (primarily for tests).
 */
export function resetOperationalMetrics(): void {
  const globalObj = globalThis as GlobalWithMetrics;
  globalObj[METRICS_STORE_KEY] = createEmptyStore();
}
