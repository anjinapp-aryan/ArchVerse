import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const RAW_PORT = process.env.E2E_PORT || "3000";
const PORT_NUM = Number(RAW_PORT);
if (!Number.isInteger(PORT_NUM) || PORT_NUM < 1 || PORT_NUM > 65535) {
  console.error(`Invalid E2E_PORT: "${RAW_PORT}". Expected an integer between 1 and 65535.`);
  process.exit(1);
}

const PORT = String(PORT_NUM);
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const IS_WINDOWS = process.platform === "win32";

const NEXT_BIN = path.resolve(process.cwd(), "node_modules/next/dist/bin/next");
const PW_CLI = path.resolve(process.cwd(), "node_modules/@playwright/test/cli.js");
const NEXT_BUILD_DIR = path.resolve(process.cwd(), ".next");

const serverEnv = {
  ...process.env,
  E2E_PORT: PORT,
  DATABASE_PROVIDER: process.env.E2E_DATABASE_PROVIDER || "sqlite",
  ARCHVERSE_DB_PATH: process.env.E2E_ARCHVERSE_DB_PATH || "./data/archverse-e2e.db",
  ARCHVERSE_FACTORY_EXECUTION_MODE: process.env.E2E_FACTORY_EXECUTION_MODE || "in-process",
  ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS:
    process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS || "studio-reviewer@archverse.local",
};

async function isArchVerseServerReady() {
  try {
    const res = await fetch(`${BASE_URL}/api/health`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return data?.status === "ok" && data?.service === "archverse";
  } catch {
    return false;
  }
}

function isPortListening() {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: HOST, port: PORT_NUM });
    const done = (listening) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function hasExited(proc) {
  return !proc || proc.exitCode !== null || proc.signalCode !== null;
}

function waitForExit(proc, timeoutMs) {
  if (hasExited(proc)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      proc.off("exit", onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    proc.once("exit", onExit);
  });
}

function killWindowsTree(pid) {
  return new Promise((resolve) => {
    execFile(
      "taskkill",
      ["/PID", String(pid), "/T", "/F"],
      { windowsHide: true, timeout: 5_000 },
      () => resolve()
    );
  });
}

async function stopOwnedServer(proc) {
  if (!proc) return;

  if (IS_WINDOWS) {
    if (hasExited(proc)) return;
    if (proc.pid) {
      await killWindowsTree(proc.pid);
    }
    if (!hasExited(proc)) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Process already terminated.
      }
      await waitForExit(proc, 3_000);
    }
  } else {
    // Signal the entire detached process group so worker children are not orphaned
    // even if the parent process exited first.
    const sendGroupSignal = (signal) => {
      if (proc.pid) {
        try {
          process.kill(-proc.pid, signal);
          return;
        } catch {
          // Fallback to direct child signal if process group no longer exists.
        }
      }
      if (!hasExited(proc)) {
        try {
          proc.kill(signal);
        } catch {
          // Process already terminated.
        }
      }
    };

    sendGroupSignal("SIGTERM");
    const exitedGracefully = await waitForExit(proc, 3_000);
    if (!exitedGracefully && !hasExited(proc)) {
      sendGroupSignal("SIGKILL");
      await waitForExit(proc, 2_000);
    } else if (hasExited(proc)) {
      sendGroupSignal("SIGKILL");
    }
  }

  // Wait briefly for the listening socket to close after process exit.
  const deadline = Date.now() + 1_500;
  while (Date.now() < deadline && (await isPortListening())) {
    await delay(100);
  }
}

async function waitForServer(serverProc, getSpawnError, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (getSpawnError()) return { ok: false, reason: "error" };
    if (hasExited(serverProc)) return { ok: false, reason: "exited" };
    if (await isArchVerseServerReady()) return { ok: true, reason: "ready" };
    await delay(250);
  }
  return { ok: false, reason: "timeout" };
}

async function main() {
  if (!existsSync(NEXT_BIN)) {
    console.error(`Next.js binary not found at ${NEXT_BIN}. Run npm install first.`);
    process.exit(1);
  }
  if (!existsSync(PW_CLI)) {
    console.error(`Playwright CLI not found at ${PW_CLI}. Run npm install first.`);
    process.exit(1);
  }

  const alreadyRunning = await isArchVerseServerReady();
  let ownedServerProc = null;
  let pwProc = null;
  let shuttingDown = false;

  const cleanupAndExit = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (pwProc && !hasExited(pwProc)) {
      try {
        pwProc.kill(signal);
      } catch {
        // Ignore if already exited.
      }
      const exited = await waitForExit(pwProc, 2_000);
      if (!exited && !hasExited(pwProc)) {
        try {
          pwProc.kill("SIGKILL");
        } catch {
          // Ignore if already exited.
        }
        await waitForExit(pwProc, 1_000);
      }
    }
    if (ownedServerProc) {
      await stopOwnedServer(ownedServerProc);
    }
    const code = signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1;
    process.exit(code);
  };

  process.on("SIGINT", () => void cleanupAndExit("SIGINT"));
  process.on("SIGTERM", () => void cleanupAndExit("SIGTERM"));
  if (!IS_WINDOWS) {
    process.on("SIGHUP", () => void cleanupAndExit("SIGHUP"));
  }

  if (!alreadyRunning) {
    if (await isPortListening()) {
      console.error(
        `Port ${PORT} on ${HOST} is already in use by a non-ArchVerse process. Stop it or set E2E_PORT=<free-port>.`
      );
      process.exit(1);
    }
    if (!existsSync(NEXT_BUILD_DIR)) {
      console.error(`Production build directory (.next) not found. Run "npm run build" before "npm run test:e2e".`);
      process.exit(1);
    }

    const recentLogs = [];
    const appendLog = (chunk, isErr) => {
      const text = chunk.toString();
      if (isErr && text.includes('does not work with "output: standalone"')) return;
      for (const line of text.split(/\r?\n/)) {
        if (!line) continue;
        recentLogs.push(line);
        if (recentLogs.length > 60) recentLogs.shift();
      }
      if (process.env.E2E_VERBOSE === "1") {
        (isErr ? process.stderr : process.stdout).write(text);
      }
    };

    ownedServerProc = spawn(
      process.execPath,
      [NEXT_BIN, "start", "--port", PORT, "--hostname", HOST],
      {
        env: serverEnv,
        stdio: ["ignore", "pipe", "pipe"],
        detached: !IS_WINDOWS,
        windowsHide: true,
      }
    );

    ownedServerProc.stdout?.on("data", (chunk) => appendLog(chunk, false));
    ownedServerProc.stderr?.on("data", (chunk) => appendLog(chunk, true));

    let spawnError = null;
    ownedServerProc.once("error", (err) => {
      spawnError = err;
    });

    const ready = await waitForServer(ownedServerProc, () => spawnError, 60_000);
    if (!ready.ok) {
      await stopOwnedServer(ownedServerProc);
      if (spawnError) {
        console.error(`Failed to start Next.js server: ${spawnError.message}`);
      } else if (ready.reason === "exited") {
        console.error(
          `Next.js server exited prematurely (code=${ownedServerProc.exitCode ?? "null"}, signal=${ownedServerProc.signalCode ?? "null"}).`
        );
      } else {
        console.error(`Server failed to become ready at ${BASE_URL} within 60s.`);
      }
      if (recentLogs.length > 0) {
        console.error("Recent server output:\n" + recentLogs.join("\n"));
      }
      process.exit(1);
    }
  }

  let exitCode = 1;
  try {
    const pwArgs = [PW_CLI, "test", ...process.argv.slice(2)];
    exitCode = await new Promise((resolve) => {
      pwProc = spawn(process.execPath, pwArgs, {
        env: { ...serverEnv, ARCHVERSE_E2E_MANAGED_SERVER: "1" },
        stdio: "inherit",
        windowsHide: true,
      });
      pwProc.once("exit", (code, signal) => {
        resolve(code ?? (signal ? 1 : 0));
      });
      pwProc.once("error", (err) => {
        console.error(`Failed to launch Playwright: ${err.message}`);
        resolve(1);
      });
    });
  } finally {
    shuttingDown = true;
    if (ownedServerProc) {
      await stopOwnedServer(ownedServerProc);
    }
  }

  process.exit(exitCode);
}

main();
