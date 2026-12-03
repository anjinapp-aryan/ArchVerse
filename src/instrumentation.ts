const SHUTDOWN_HOOKS_REGISTERED_KEY = Symbol.for(
  "archverse.runtime.shutdownHooksRegistered"
);

type GlobalWithShutdownHooks = typeof globalThis & {
  [SHUTDOWN_HOOKS_REGISTERED_KEY]?: boolean;
};

/**
 * Next.js Server Instrumentation hook (`src/instrumentation.ts`).
 * Runs once on Node.js server boot to:
 * 1. Emit non-sensitive startup configuration diagnostics.
 * 2. Recover orphaned `running`/`validating` AI Content Factory jobs left by an
 *    ungraceful restart.
 * 3. Register `SIGTERM` / `SIGINT` handlers that checkpoint SQLite WAL journals
 *    and close database handles cleanly before exit.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const [
    { closeAllDatabaseAdapters },
    { closeAllDatabases },
    { recoverOrphanedFactoryJobsOnce },
    { waitForAllBackgroundFactoryJobs },
    { logInfo, logStartupDiagnosticsOnce, logWarn },
  ] = await Promise.all([
    import("@/server/database"),
    import("@/server/learning/db"),
    import("@/server/factory/factoryRepository"),
    import("@/server/factory/pipeline"),
    import("@/server/observability"),
  ]);

  try {
    logStartupDiagnosticsOnce({ route: "instrumentation.register" });
  } catch (error) {
    logWarn("startup_diagnostics_failed", { error });
  }

  // Only run startup orphan recovery outside serverless worker-only mode (unless in-process)
  if (process.env.VERCEL !== "1") {
    try {
      const recovery = await recoverOrphanedFactoryJobsOnce();
      if (recovery && recovery.recoveredCount > 0) {
        logWarn("factory.startup.orphan_recovery", {
          recoveredCount: recovery.recoveredCount,
          recoveredJobIds: recovery.recoveredJobIds,
        });
      }
    } catch (error) {
      logWarn("factory.startup.orphan_recovery_failed", { error });
    }
  }

  const globalObj = globalThis as GlobalWithShutdownHooks;
  if (!globalObj[SHUTDOWN_HOOKS_REGISTERED_KEY]) {
    globalObj[SHUTDOWN_HOOKS_REGISTERED_KEY] = true;

    let shutdownStarted = false;
    const handleShutdown = async (signal: "SIGTERM" | "SIGINT") => {
      if (shutdownStarted) {
        return;
      }
      shutdownStarted = true;
      try {
        logInfo("server.shutdown.initiated", { signal });
        // Give active HTTP requests and background factory jobs a bounded grace
        // window to finish writes before draining Postgres pools & SQLite journals.
        await Promise.race([
          waitForAllBackgroundFactoryJobs(),
          new Promise<void>((resolve) => setTimeout(resolve, 4_000)),
        ]);
        await closeAllDatabaseAdapters();
        closeAllDatabases();
        logInfo("server.shutdown.databases_closed", { signal });
      } catch (error) {
        logWarn("server.shutdown.cleanup_error", { signal, error });
      }
    };

    process.once("SIGTERM", () => {
      void handleShutdown("SIGTERM");
    });
    process.once("SIGINT", () => {
      void handleShutdown("SIGINT");
    });
    process.once("exit", () => {
      try {
        closeAllDatabases();
      } catch {
        // Ignore errors during synchronous process exit
      }
    });
  }
}
