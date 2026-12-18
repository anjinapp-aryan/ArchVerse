import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const PORT = process.env.E2E_PORT || "3000";
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;

const serverEnv = {
  ...process.env,
  DATABASE_PROVIDER: process.env.E2E_DATABASE_PROVIDER || "sqlite",
  ARCHVERSE_DB_PATH: process.env.E2E_ARCHVERSE_DB_PATH || "./data/archverse-e2e.db",
  ARCHVERSE_FACTORY_EXECUTION_MODE: process.env.E2E_FACTORY_EXECUTION_MODE || "in-process",
  ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS:
    process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS || "studio-reviewer@archverse.local",
};

async function isServerReady() {
  try {
    const res = await fetch(`${BASE_URL}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isServerReady()) return true;
    await delay(300);
  }
  return false;
}

async function main() {
  const alreadyRunning = await isServerReady();
  let serverProc = null;

  if (!alreadyRunning) {
    serverProc = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "--port", PORT, "--hostname", HOST],
      {
        env: serverEnv,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    serverProc.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      if (!text.includes("does not work with \"output: standalone\"")) {
        process.stderr.write(text);
      }
    });

    const ready = await waitForServer(60_000);
    if (!ready) {
      serverProc.kill("SIGKILL");
      console.error(`Server failed to become ready at ${BASE_URL} within 60s.`);
      process.exit(1);
    }
  }

  let exitCode = 1;
  try {
    const pwArgs = ["node_modules/@playwright/test/cli.js", "test", ...process.argv.slice(2)];
    exitCode = await new Promise((resolve) => {
      const pw = spawn(process.execPath, pwArgs, {
        env: { ...serverEnv, ARCHVERSE_E2E_MANAGED_SERVER: "1" },
        stdio: "inherit",
      });
      pw.on("exit", (code, signal) => {
        resolve(code ?? (signal ? 1 : 0));
      });
      pw.on("error", () => resolve(1));
    });
  } finally {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill("SIGKILL");
      await Promise.race([
        new Promise((resolve) => serverProc.once("exit", resolve)),
        delay(3_000),
      ]);
    }
  }

  process.exit(exitCode);
}

main();
