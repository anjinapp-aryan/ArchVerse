import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { GenerationJobRecord } from "@/engine/factory";
import {
  closeAllDatabaseAdapters,
  getDatabaseAdapter,
  type DatabaseConnectionOptions,
} from "@/server/database";
import {
  claimNextQueuedFactoryJob,
  executeClaimedFactoryJobForWorker,
  getFactoryJobById,
  insertFactoryAuditLog,
  ProviderError,
  recoverOrphanedFactoryJobs,
  renewFactoryJobLease,
  updateFactoryJobState,
  type FactoryPipelineOptions,
  type FactoryRepositoryOptions,
} from "@/server/factory";
import {
  logError,
  logInfo,
  logWarn,
  redactSensitiveString,
} from "@/server/observability";

export const DEFAULT_WORKER_POLL_INTERVAL_MS = 2_000;
export const DEFAULT_WORKER_LEASE_DURATION_MS = 60_000;
export const DEFAULT_WORKER_MAX_CONCURRENT_JOBS = 2;
export const DEFAULT_WORKER_ORPHAN_RECOVERY_INTERVAL_MS = 60_000;
export const DEFAULT_WORKER_MAX_RETRIES = 3;
export const DEFAULT_WORKER_BASE_BACKOFF_MS = 5_000;
export const DEFAULT_WORKER_MAX_BACKOFF_MS = 5 * 60_000;
export const DEFAULT_WORKER_SHUTDOWN_TIMEOUT_MS = 30_000;

export interface FactoryWorkerOptions extends DatabaseConnectionOptions {
  readonly workerId?: string;
  readonly maxConcurrentJobs?: number;
  readonly pollIntervalMs?: number;
  readonly leaseDurationMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly orphanRecoveryIntervalMs?: number;
  readonly orphanStaleThresholdMs?: number;
  readonly maxRetries?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly shutdownTimeoutMs?: number;
  readonly closeAdaptersOnStop?: boolean;
  readonly registerSignalHandlers?: boolean;
  readonly signal?: AbortSignal;
  readonly pipelineOptions?: FactoryPipelineOptions;
}

export interface FactoryWorkerTickOptions extends FactoryWorkerOptions {
  readonly runOrphanRecovery?: boolean;
}

export interface FactoryWorkerTickResult {
  readonly workerId: string;
  readonly recoveredOrphanedCount: number;
  readonly claimedJobIds: readonly string[];
  readonly completedJobIds: readonly string[];
  readonly retriedJobIds: readonly string[];
  readonly failedJobIds: readonly string[];
}

export interface FactoryWorkerHandle {
  readonly workerId: string;
  readonly done: Promise<void>;
  stop(reason?: string): Promise<void>;
  isRunning(): boolean;
  getActiveJobIds(): readonly string[];
}

interface ResolvedWorkerConfig {
  readonly workerId: string;
  readonly maxConcurrentJobs: number;
  readonly pollIntervalMs: number;
  readonly leaseDurationMs: number;
  readonly heartbeatIntervalMs: number;
  readonly orphanRecoveryIntervalMs: number;
  readonly orphanStaleThresholdMs?: number;
  readonly maxRetries: number;
  readonly baseBackoffMs: number;
  readonly maxBackoffMs: number;
  readonly shutdownTimeoutMs: number;
  readonly closeAdaptersOnStop: boolean;
  readonly registerSignalHandlers: boolean;
  readonly repoOptions: FactoryRepositoryOptions;
  readonly pipelineOptions: FactoryPipelineOptions;
}

function resolveEnvPositiveInt(
  envKey: string,
  fallback: number,
  min: number,
  max: number
): number {
  const raw = process.env[envKey]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function createDefaultWorkerId(): string {
  const safeHost = hostname()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, 24);
  return `worker_${safeHost || "node"}_${process.pid}_${randomUUID().slice(0, 8)}`;
}

function resolveWorkerConfig(
  options?: FactoryWorkerOptions
): ResolvedWorkerConfig {
  const maxConcurrentJobs = clampInt(
    options?.maxConcurrentJobs,
    resolveEnvPositiveInt(
      "ARCHVERSE_FACTORY_WORKER_CONCURRENCY",
      DEFAULT_WORKER_MAX_CONCURRENT_JOBS,
      1,
      32
    ),
    1,
    32
  );

  const pollIntervalMs = clampInt(
    options?.pollIntervalMs,
    resolveEnvPositiveInt(
      "ARCHVERSE_FACTORY_WORKER_POLL_MS",
      DEFAULT_WORKER_POLL_INTERVAL_MS,
      25,
      300_000
    ),
    25,
    300_000
  );

  const leaseDurationMs = clampInt(
    options?.leaseDurationMs,
    resolveEnvPositiveInt(
      "ARCHVERSE_FACTORY_WORKER_LEASE_MS",
      DEFAULT_WORKER_LEASE_DURATION_MS,
      200,
      3_600_000
    ),
    200,
    3_600_000
  );

  const defaultHeartbeat = Math.max(50, Math.floor(leaseDurationMs / 3));
  const heartbeatIntervalMs = clampInt(
    options?.heartbeatIntervalMs,
    defaultHeartbeat,
    50,
    Math.max(50, Math.floor(leaseDurationMs / 2))
  );

  const orphanRecoveryIntervalMs = clampInt(
    options?.orphanRecoveryIntervalMs,
    DEFAULT_WORKER_ORPHAN_RECOVERY_INTERVAL_MS,
    100,
    3_600_000
  );

  const maxRetries = clampInt(
    options?.maxRetries,
    resolveEnvPositiveInt(
      "ARCHVERSE_FACTORY_WORKER_MAX_RETRIES",
      DEFAULT_WORKER_MAX_RETRIES,
      0,
      20
    ),
    0,
    20
  );

  const baseBackoffMs = clampInt(
    options?.baseBackoffMs,
    DEFAULT_WORKER_BASE_BACKOFF_MS,
    10,
    300_000
  );
  const maxBackoffMs = clampInt(
    options?.maxBackoffMs,
    DEFAULT_WORKER_MAX_BACKOFF_MS,
    baseBackoffMs,
    3_600_000
  );

  const shutdownTimeoutMs = clampInt(
    options?.shutdownTimeoutMs,
    DEFAULT_WORKER_SHUTDOWN_TIMEOUT_MS,
    100,
    300_000
  );

  const dbOpts: DatabaseConnectionOptions = {
    ...(options?.provider ?? options?.pipelineOptions?.provider
      ? { provider: options?.provider ?? options?.pipelineOptions?.provider }
      : {}),
    ...(options?.dbPath ?? options?.pipelineOptions?.dbPath
      ? { dbPath: options?.dbPath ?? options?.pipelineOptions?.dbPath }
      : {}),
    ...(options?.databaseUrl ?? options?.pipelineOptions?.databaseUrl
      ? {
          databaseUrl:
            options?.databaseUrl ?? options?.pipelineOptions?.databaseUrl,
        }
      : {}),
    ...(options?.databaseUrlDirect ?? options?.pipelineOptions?.databaseUrlDirect
      ? {
          databaseUrlDirect:
            options?.databaseUrlDirect ??
            options?.pipelineOptions?.databaseUrlDirect,
        }
      : {}),
  };

  const pipelineOptions: FactoryPipelineOptions = {
    ...options?.pipelineOptions,
    ...dbOpts,
  };

  return {
    workerId: options?.workerId?.trim() || createDefaultWorkerId(),
    maxConcurrentJobs,
    pollIntervalMs,
    leaseDurationMs,
    heartbeatIntervalMs,
    orphanRecoveryIntervalMs,
    orphanStaleThresholdMs: options?.orphanStaleThresholdMs,
    maxRetries,
    baseBackoffMs,
    maxBackoffMs,
    shutdownTimeoutMs,
    closeAdaptersOnStop: options?.closeAdaptersOnStop ?? true,
    registerSignalHandlers: options?.registerSignalHandlers ?? false,
    repoOptions: dbOpts,
    pipelineOptions,
  };
}

const TRANSIENT_ERROR_CODES = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "SQLITE_BUSY",
  "SQLITE_LOCKED",
  "RATE_LIMIT",
  "TIMEOUT",
  "PROVIDER_UNAVAILABLE",
  "NETWORK_ERROR",
]);

const NON_TRANSIENT_SERVICE_CODES = new Set([
  "JOB_NOT_FOUND",
  "JOB_CANCELLED",
  "JOB_ALREADY_PUBLISHED",
  "JOB_NOT_RUNNABLE",
  "JOB_ALREADY_RUNNING",
  "NO_ACTIVE_VERSION",
  "FORBIDDEN",
  "UNAUTHORIZED",
  "INVALID_INPUT",
  "VALIDATION_ERROR",
  "PROVIDER_NOT_CONFIGURED",
]);

/**
 * Classifies whether a pipeline/provider failure is transient and eligible
 * for exponential-backoff retry.
 */
export function isTransientFactoryError(error: unknown): boolean {
  if (!error) {
    return false;
  }

  if (error instanceof ProviderError) {
    if (error.retryable) {
      return true;
    }
    return error.status === 408 || error.status === 429 || error.status >= 500;
  }

  const record = error as {
    readonly name?: unknown;
    readonly code?: unknown;
    readonly status?: unknown;
    readonly retryable?: unknown;
    readonly message?: unknown;
  };

  if (typeof record.retryable === "boolean") {
    return record.retryable;
  }

  const code = typeof record.code === "string" ? record.code.toUpperCase() : "";
  if (NON_TRANSIENT_SERVICE_CODES.has(code)) {
    return false;
  }
  if (TRANSIENT_ERROR_CODES.has(code)) {
    return true;
  }

  if (typeof record.status === "number" && Number.isFinite(record.status)) {
    if (record.status === 408 || record.status === 429 || record.status >= 500) {
      return true;
    }
    if (record.status >= 400 && record.status < 500) {
      return false;
    }
  }

  if (record.name === "AbortError") {
    return true;
  }

  const msg =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof record.message === "string"
        ? record.message.toLowerCase()
        : "";

  return (
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("rate limit") ||
    msg.includes("too many requests") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("service unavailable") ||
    msg.includes("bad gateway") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("socket hang up") ||
    msg.includes("database is locked") ||
    msg.includes("deadlock")
  );
}

/**
 * Computes capped exponential backoff delay in milliseconds for retry `retryCount`.
 */
export function computeRetryBackoffMs(
  retryCount: number,
  baseBackoffMs = DEFAULT_WORKER_BASE_BACKOFF_MS,
  maxBackoffMs = DEFAULT_WORKER_MAX_BACKOFF_MS
): number {
  const normalizedRetry = Math.max(0, Math.floor(retryCount));
  const rawDelay = baseBackoffMs * Math.pow(2, normalizedRetry);
  if (!Number.isFinite(rawDelay)) {
    return maxBackoffMs;
  }
  return Math.min(maxBackoffMs, Math.max(baseBackoffMs, Math.floor(rawDelay)));
}

type ClaimedJobOutcome = "completed" | "retried" | "failed" | "cancelled";

async function executeClaimedJobWithLifecycle(
  job: GenerationJobRecord,
  config: ResolvedWorkerConfig
): Promise<ClaimedJobOutcome> {
  const startedAtMs = Date.now();
  let heartbeatInFlight = false;

  const renewLeaseOnce = async (): Promise<void> => {
    if (heartbeatInFlight) {
      return;
    }
    heartbeatInFlight = true;
    try {
      const renewed = await renewFactoryJobLease(
        job.id,
        config.workerId,
        config.leaseDurationMs,
        config.repoOptions
      );
      if (!renewed) {
        logWarn("factory.worker.lease_lost", {
          workerId: config.workerId,
          jobId: job.id,
        });
      }
    } catch (heartbeatError) {
      logWarn("factory.worker.heartbeat_error", {
        workerId: config.workerId,
        jobId: job.id,
        errorMessage: redactSensitiveString(
          heartbeatError instanceof Error
            ? heartbeatError.message
            : String(heartbeatError)
        ),
      });
    } finally {
      heartbeatInFlight = false;
    }
  };

  const heartbeatTimer = setInterval(() => {
    void renewLeaseOnce();
  }, config.heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  logInfo("factory.worker.job_claimed", {
    workerId: config.workerId,
    jobId: job.id,
    providerId: job.providerId,
    retryCount: job.retryCount,
    leaseDurationMs: config.leaseDurationMs,
  });

  try {
    const result = await executeClaimedFactoryJobForWorker(job.id, {
      ...config.pipelineOptions,
      workerId: config.workerId,
      leaseDurationMs: config.leaseDurationMs,
      onHeartbeat: renewLeaseOnce,
    });

    logInfo("factory.worker.job_completed", {
      workerId: config.workerId,
      jobId: job.id,
      versionId: result.version.id,
      versionNumber: result.version.versionNumber,
      status: result.job.status,
      durationMs: Math.max(0, Date.now() - startedAtMs),
    });
    return "completed";
  } catch (error) {
    const rawMessage =
      error instanceof Error ? error.message : "Worker job execution failed.";
    const safeError = redactSensitiveString(rawMessage).slice(0, 600);

    let latestJob: GenerationJobRecord | null = null;
    try {
      latestJob = await getFactoryJobById(job.id, config.repoOptions);
    } catch {
      latestJob = null;
    }

    if (latestJob?.status === "cancelled") {
      logInfo("factory.worker.job_cancelled", {
        workerId: config.workerId,
        jobId: job.id,
        durationMs: Math.max(0, Date.now() - startedAtMs),
      });
      return "cancelled";
    }

    const transient = isTransientFactoryError(error);
    const currentRetryCount = latestJob?.retryCount ?? job.retryCount;

    if (transient && currentRetryCount < config.maxRetries) {
      const nextRetryCount = currentRetryCount + 1;
      const backoffMs = computeRetryBackoffMs(
        currentRetryCount,
        config.baseBackoffMs,
        config.maxBackoffMs
      );
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const nextRetryAtIso = new Date(nowMs + backoffMs).toISOString();

      try {
        await updateFactoryJobState(
          job.id,
          {
            status: "queued",
            retryCount: nextRetryCount,
            errorMessage: safeError,
            workerId: null,
            leaseExpiresAtIso: null,
            heartbeatAtIso: null,
            nextRetryAtIso,
            updatedAtIso: nowIso,
          },
          config.repoOptions
        );

        await insertFactoryAuditLog(
          {
            id: `audit_${randomUUID()}`,
            actorLearnerId: "system",
            action: "job.retry_scheduled",
            jobId: job.id,
            ...(latestJob?.activeVersionId
              ? { versionId: latestJob.activeVersionId }
              : {}),
            details: {
              workerId: config.workerId,
              retryCount: nextRetryCount,
              maxRetries: config.maxRetries,
              backoffMs,
              nextRetryAtIso,
              reason: safeError,
            },
            createdAtIso: nowIso,
          },
          config.repoOptions
        );

        logWarn("factory.worker.job_retry_scheduled", {
          workerId: config.workerId,
          jobId: job.id,
          retryCount: nextRetryCount,
          maxRetries: config.maxRetries,
          backoffMs,
          nextRetryAtIso,
          errorMessage: safeError,
        });
        return "retried";
      } catch (retryScheduleError) {
        logError("factory.worker.retry_schedule_failed", {
          workerId: config.workerId,
          jobId: job.id,
          errorMessage: redactSensitiveString(
            retryScheduleError instanceof Error
              ? retryScheduleError.message
              : String(retryScheduleError)
          ),
        });
      }
    }

    // Ensure lease is released and terminal status is 'failed' if error occurred
    // before runPipelineStages entered its own failure handler.
    if (
      latestJob &&
      (latestJob.status === "running" ||
        latestJob.status === "validating" ||
        latestJob.status === "queued")
    ) {
      const failedIso = new Date().toISOString();
      try {
        await updateFactoryJobState(
          job.id,
          {
            status: "failed",
            errorMessage: safeError,
            workerId: null,
            leaseExpiresAtIso: null,
            heartbeatAtIso: null,
            nextRetryAtIso: null,
            updatedAtIso: failedIso,
          },
          config.repoOptions
        );
      } catch {
        // Ignore secondary update failure when DB is closing
      }
    }

    logError("factory.worker.job_failed", {
      workerId: config.workerId,
      jobId: job.id,
      retryCount: currentRetryCount,
      maxRetries: config.maxRetries,
      transient,
      errorMessage: safeError,
      durationMs: Math.max(0, Date.now() - startedAtMs),
    });
    return "failed";
  } finally {
    clearInterval(heartbeatTimer);
  }
}

/**
 * Executes a single bounded worker poll tick: optionally recovers orphaned
 * jobs/expired leases, claims up to `maxConcurrentJobs` queued jobs, and
 * awaits their completion.
 */
export async function runFactoryWorkerTick(
  options?: FactoryWorkerTickOptions
): Promise<FactoryWorkerTickResult> {
  const config = resolveWorkerConfig(options);
  await getDatabaseAdapter(config.repoOptions).ensureMigrated();

  let recoveredOrphanedCount = 0;
  if (options?.runOrphanRecovery !== false) {
    const recovery = await recoverOrphanedFactoryJobs({
      ...config.repoOptions,
      ...(config.orphanStaleThresholdMs !== undefined
        ? { staleThresholdMs: config.orphanStaleThresholdMs }
        : {}),
    });
    recoveredOrphanedCount = recovery.recoveredCount;
    if (recovery.recoveredCount > 0) {
      logWarn("factory.worker.orphans_recovered", {
        workerId: config.workerId,
        recoveredCount: recovery.recoveredCount,
        recoveredJobIds: recovery.recoveredJobIds,
      });
    }
  }

  const claimedJobs: GenerationJobRecord[] = [];
  for (let i = 0; i < config.maxConcurrentJobs; i += 1) {
    const claimed = await claimNextQueuedFactoryJob(
      config.workerId,
      config.leaseDurationMs,
      config.repoOptions
    );
    if (!claimed) {
      break;
    }
    claimedJobs.push(claimed);
  }

  const completedJobIds: string[] = [];
  const retriedJobIds: string[] = [];
  const failedJobIds: string[] = [];

  if (claimedJobs.length > 0) {
    const outcomes = await Promise.all(
      claimedJobs.map(async (job) => ({
        jobId: job.id,
        outcome: await executeClaimedJobWithLifecycle(job, config),
      }))
    );

    for (const entry of outcomes) {
      if (entry.outcome === "completed") {
        completedJobIds.push(entry.jobId);
      } else if (entry.outcome === "retried") {
        retriedJobIds.push(entry.jobId);
      } else if (entry.outcome === "failed") {
        failedJobIds.push(entry.jobId);
      }
    }
  }

  return {
    workerId: config.workerId,
    recoveredOrphanedCount,
    claimedJobIds: claimedJobs.map((j) => j.id),
    completedJobIds,
    retriedJobIds,
    failedJobIds,
  };
}

/**
 * Starts the continuous standalone AI Content Factory worker loop with
 * bounded concurrency, periodic lease heartbeats, orphan recovery, and
 * graceful shutdown draining.
 */
export function startFactoryWorkerLoop(
  options?: FactoryWorkerOptions
): FactoryWorkerHandle {
  const config = resolveWorkerConfig(options);
  const activeJobs = new Map<string, Promise<void>>();

  let running = true;
  let stopping = false;
  let stopPromise: Promise<void> | null = null;
  let wakeTimerResolve: (() => void) | null = null;
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  let lastOrphanRecoveryAtMs = 0;

  const wakeLoop = (): void => {
    if (wakeTimer) {
      clearTimeout(wakeTimer);
      wakeTimer = null;
    }
    if (wakeTimerResolve) {
      const resolve = wakeTimerResolve;
      wakeTimerResolve = null;
      resolve();
    }
  };

  const sleepWithWake = (ms: number): Promise<void> => {
    if (stopping || ms <= 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      wakeTimerResolve = resolve;
      wakeTimer = setTimeout(() => {
        wakeTimer = null;
        wakeTimerResolve = null;
        resolve();
      }, ms);
      wakeTimer.unref?.();
    });
  };

  const onSigterm = (): void => {
    void stop("SIGTERM");
  };
  const onSigint = (): void => {
    void stop("SIGINT");
  };
  const onAbort = (): void => {
    void stop("AbortSignal");
  };

  if (config.registerSignalHandlers) {
    process.on("SIGTERM", onSigterm);
    process.on("SIGINT", onSigint);
  }
  if (options?.signal) {
    if (options.signal.aborted) {
      stopping = true;
    } else {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const cleanupListeners = (): void => {
    if (config.registerSignalHandlers) {
      process.off("SIGTERM", onSigterm);
      process.off("SIGINT", onSigint);
    }
    options?.signal?.removeEventListener("abort", onAbort);
  };

  const done = (async () => {
    const adapter = getDatabaseAdapter(config.repoOptions);
    await adapter.ensureMigrated();

    logInfo("factory.worker.started", {
      workerId: config.workerId,
      provider: adapter.provider,
      maxConcurrentJobs: config.maxConcurrentJobs,
      pollIntervalMs: config.pollIntervalMs,
      leaseDurationMs: config.leaseDurationMs,
      heartbeatIntervalMs: config.heartbeatIntervalMs,
      orphanRecoveryIntervalMs: config.orphanRecoveryIntervalMs,
      maxRetries: config.maxRetries,
    });

    try {
      while (!stopping) {
        try {
          const nowMs = Date.now();
          if (
            nowMs - lastOrphanRecoveryAtMs >=
            config.orphanRecoveryIntervalMs
          ) {
            lastOrphanRecoveryAtMs = nowMs;
            const recovery = await recoverOrphanedFactoryJobs({
              ...config.repoOptions,
              ...(config.orphanStaleThresholdMs !== undefined
                ? { staleThresholdMs: config.orphanStaleThresholdMs }
                : {}),
            });
            if (recovery.recoveredCount > 0) {
              logWarn("factory.worker.orphans_recovered", {
                workerId: config.workerId,
                recoveredCount: recovery.recoveredCount,
                recoveredJobIds: recovery.recoveredJobIds,
              });
            }
          }

          while (!stopping && activeJobs.size < config.maxConcurrentJobs) {
            const claimed = await claimNextQueuedFactoryJob(
              config.workerId,
              config.leaseDurationMs,
              config.repoOptions
            );
            if (!claimed) {
              break;
            }

            const jobPromise = executeClaimedJobWithLifecycle(claimed, config)
              .then(() => undefined)
              .catch((unexpectedError) => {
                logError("factory.worker.unhandled_job_error", {
                  workerId: config.workerId,
                  jobId: claimed.id,
                  errorMessage: redactSensitiveString(
                    unexpectedError instanceof Error
                      ? unexpectedError.message
                      : String(unexpectedError)
                  ),
                });
              })
              .finally(() => {
                activeJobs.delete(claimed.id);
                if (!stopping) {
                  wakeLoop();
                }
              });

            activeJobs.set(claimed.id, jobPromise);
          }
        } catch (tickError) {
          logError("factory.worker.tick_error", {
            workerId: config.workerId,
            errorMessage: redactSensitiveString(
              tickError instanceof Error ? tickError.message : String(tickError)
            ),
          });
        }

        if (!stopping) {
          await sleepWithWake(config.pollIntervalMs);
        }
      }
    } finally {
      if (activeJobs.size > 0) {
        logInfo("factory.worker.draining", {
          workerId: config.workerId,
          activeJobCount: activeJobs.size,
          activeJobIds: Array.from(activeJobs.keys()),
          shutdownTimeoutMs: config.shutdownTimeoutMs,
        });

        let drainTimeout: ReturnType<typeof setTimeout> | null = null;
        const drainPromise = Promise.allSettled(activeJobs.values());
        const timeoutPromise = new Promise<"timeout">((resolve) => {
          drainTimeout = setTimeout(
            () => resolve("timeout"),
            config.shutdownTimeoutMs
          );
          drainTimeout.unref?.();
        });

        const raceOutcome = await Promise.race([
          drainPromise.then(() => "drained" as const),
          timeoutPromise,
        ]);
        if (drainTimeout) {
          clearTimeout(drainTimeout);
        }

        if (raceOutcome === "timeout" && activeJobs.size > 0) {
          logWarn("factory.worker.shutdown_timeout", {
            workerId: config.workerId,
            remainingJobCount: activeJobs.size,
            remainingJobIds: Array.from(activeJobs.keys()),
          });
        }
      }

      if (config.closeAdaptersOnStop) {
        try {
          await closeAllDatabaseAdapters();
        } catch (closeError) {
          logWarn("factory.worker.db_close_error", {
            workerId: config.workerId,
            errorMessage: redactSensitiveString(
              closeError instanceof Error
                ? closeError.message
                : String(closeError)
            ),
          });
        }
      }

      cleanupListeners();
      running = false;

      logInfo("factory.worker.stopped", {
        workerId: config.workerId,
      });
    }
  })();

  function stop(reason = "manual"): Promise<void> {
    if (!stopPromise) {
      stopping = true;
      logInfo("factory.worker.stopping", {
        workerId: config.workerId,
        reason,
        activeJobCount: activeJobs.size,
      });
      wakeLoop();
      stopPromise = done.catch(() => undefined);
    }
    return stopPromise;
  }

  return {
    workerId: config.workerId,
    done,
    stop,
    isRunning: () => running,
    getActiveJobIds: () => Array.from(activeJobs.keys()),
  };
}
