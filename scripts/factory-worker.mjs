#!/usr/bin/env node

import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(REPO_ROOT, "src");

function resolveTsFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function isTsPath(filePath) {
  return (
    filePath.endsWith(".ts") ||
    filePath.endsWith(".tsx") ||
    filePath.endsWith(".mts")
  );
}

// Register Node 24 ESM hooks so @/* tsconfig path aliases, extensionless TS
// imports, and subpath imports (e.g. next/server) resolve cleanly without
// external runtime transpilers.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = resolveTsFile(path.join(SRC_DIR, specifier.slice(2)));
      if (target) {
        return {
          url: pathToFileURL(target).href,
          ...(isTsPath(target) ? { format: "module-typescript" } : {}),
          shortCircuit: true,
        };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveTsFile(path.resolve(parentDir, specifier));
      if (target) {
        return {
          url: pathToFileURL(target).href,
          ...(isTsPath(target) ? { format: "module-typescript" } : {}),
          shortCircuit: true,
        };
      }
    }

    try {
      const resolved = nextResolve(specifier, context);
      if (resolved.url && isTsPath(resolved.url)) {
        return { ...resolved, format: "module-typescript" };
      }
      return resolved;
    } catch (error) {
      if (
        error &&
        error.code === "ERR_MODULE_NOT_FOUND" &&
        !specifier.endsWith(".js")
      ) {
        return nextResolve(`${specifier}.js`, context);
      }
      throw error;
    }
  },
});

function printUsage() {
  console.log(
    [
      "ArchVerse Standalone AI Content Factory Worker CLI",
      "",
      "Usage:",
      "  node scripts/factory-worker.mjs [options]",
      "",
      "Options:",
      "  --once                         Claim and run one batch of queued jobs, then exit",
      "  --worker-id <id>               Explicit worker identifier",
      "  --concurrency <n>              Max concurrent jobs (default: 2)",
      "  --poll-ms <ms>                 Poll interval in milliseconds (default: 2000)",
      "  --lease-ms <ms>                Job lease duration in milliseconds (default: 60000)",
      "  --heartbeat-ms <ms>            Lease heartbeat interval in ms (default: leaseMs / 3)",
      "  --orphan-interval-ms <ms>      Orphan recovery interval in ms (default: 60000)",
      "  --max-retries <n>              Max transient failure retries (default: 3)",
      "  --shutdown-timeout-ms <ms>     Graceful drain timeout in ms (default: 30000)",
      "  --provider <sqlite|postgres>   Override DATABASE_PROVIDER",
      "  --db <path>                    SQLite DB path (when provider=sqlite)",
      "  -h, --help                     Show this help message",
    ].join("\n")
  );
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    return { help: true, flags: {} };
  }

  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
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
    if (key === "once") {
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

  return { help: false, flags };
}

function parseOptionalInt(raw, flagName) {
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid integer for --${flagName}: "${raw}"`);
  }
  return parsed;
}

function sanitizeErrorMessage(error) {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "postgres://[REDACTED]");
}

async function main() {
  const { help, flags } = parseCliArgs(process.argv);
  if (help) {
    printUsage();
    return;
  }

  const workerModuleUrl = pathToFileURL(
    path.join(SRC_DIR, "server", "worker", "factoryWorker.ts")
  ).href;
  const dbModuleUrl = pathToFileURL(
    path.join(SRC_DIR, "server", "database", "index.ts")
  ).href;

  const [{ runFactoryWorkerTick, startFactoryWorkerLoop }, { closeAllDatabaseAdapters }] =
    await Promise.all([import(workerModuleUrl), import(dbModuleUrl)]);

  const provider = flags.provider?.trim().toLowerCase();
  if (provider && provider !== "sqlite" && provider !== "postgres") {
    throw new Error(
      `Unsupported --provider "${flags.provider}". Expected "sqlite" or "postgres".`
    );
  }

  const workerOptions = {
    ...(flags["worker-id"] ? { workerId: flags["worker-id"].trim() } : {}),
    ...(flags.concurrency !== undefined
      ? { maxConcurrentJobs: parseOptionalInt(flags.concurrency, "concurrency") }
      : {}),
    ...(flags["poll-ms"] !== undefined
      ? { pollIntervalMs: parseOptionalInt(flags["poll-ms"], "poll-ms") }
      : {}),
    ...(flags["lease-ms"] !== undefined
      ? { leaseDurationMs: parseOptionalInt(flags["lease-ms"], "lease-ms") }
      : {}),
    ...(flags["heartbeat-ms"] !== undefined
      ? {
          heartbeatIntervalMs: parseOptionalInt(
            flags["heartbeat-ms"],
            "heartbeat-ms"
          ),
        }
      : {}),
    ...(flags["orphan-interval-ms"] !== undefined
      ? {
          orphanRecoveryIntervalMs: parseOptionalInt(
            flags["orphan-interval-ms"],
            "orphan-interval-ms"
          ),
        }
      : {}),
    ...(flags["max-retries"] !== undefined
      ? { maxRetries: parseOptionalInt(flags["max-retries"], "max-retries") }
      : {}),
    ...(flags["shutdown-timeout-ms"] !== undefined
      ? {
          shutdownTimeoutMs: parseOptionalInt(
            flags["shutdown-timeout-ms"],
            "shutdown-timeout-ms"
          ),
        }
      : {}),
    ...(provider ? { provider } : {}),
    ...(flags.db ? { dbPath: flags.db } : {}),
  };

  if (flags.once === "true") {
    try {
      const result = await runFactoryWorkerTick(workerOptions);
      console.log(JSON.stringify(result, null, 2));
    } finally {
      await closeAllDatabaseAdapters();
    }
    return;
  }

  const handle = startFactoryWorkerLoop({
    ...workerOptions,
    registerSignalHandlers: true,
    closeAdaptersOnStop: true,
  });

  await handle.done;
}

main().catch((error) => {
  console.error(`[factory-worker] ${sanitizeErrorMessage(error)}`);
  process.exit(1);
});
