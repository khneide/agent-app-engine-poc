import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

async function availablePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
  } catch (error) {
    throw new Error(`launcher expected an available loopback port, observed ${error.message}`, { cause: error });
  }
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function launch(start, port, dataDir) {
  const child = spawn(start, ["--port", String(port), "--data-dir", dataDir], {
    detached: true, // Signal the package's process group, including launcher children.
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  const ended = new AbortController();
  child.once("error", error => ended.abort(error));
  child.once("exit", (code, signal) => {
    ended.abort(new Error(signal ? `exited on ${signal}` : `exited with code ${code}`));
  });
  let log = "";
  function append(chunk) {
    log = (log + chunk).slice(-4096);
  }
  child.stdout.setEncoding("utf8").on("data", append);
  child.stderr.setEncoding("utf8").on("data", append);

  function signalGroup(signal) {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }

  function failure(expected, observed) {
    const output = log.trim();
    return new Error(`launcher expected ${expected}, observed ${observed}${output ? "\n" + output : ""}`);
  }

  return {
    async ready(baseURL) {
      const endpoint = baseURL + "/healthz";
      const signal = AbortSignal.any([ended.signal, AbortSignal.timeout(30_000)]);
      let observed = "no response";
      while (!signal.aborted) {
        try {
          const response = await fetch(endpoint, { signal, redirect: "manual" });
          await response.body?.cancel();
          if (response.status === 200) return;
          observed = `HTTP ${response.status}`;
        } catch (error) {
          if (!signal.aborted) observed = error.cause?.message ?? error.message;
        }
        await delay(100, undefined, { signal }).catch(() => {});
      }
      throw failure("GET /healthz to return HTTP 200 within 30 s",
        ended.signal.aborted ? ended.signal.reason.message : `readiness timed out (${observed})`);
    },
    assertRunning() {
      if (ended.signal.aborted) throw failure("the package to stay running", ended.signal.reason.message);
    },
    async stop() {
      signalGroup("SIGTERM");
      const stopped = await Promise.race([closed.then(() => true), delay(5000, false, { ref: false })]);
      signalGroup("SIGKILL"); // Stop any remaining workers, even if the foreground launcher exited.
      if (!stopped) {
        await closed;
        throw failure("exit after SIGTERM", "forced shutdown after 5 s");
      }
    },
    forceStop() { signalGroup("SIGKILL"); },
  };
}

// Each callback gets a ready package. Restart preserves its URL and storage.
export async function withScenario(packageDir, name, exercise) {
  const start = resolve(packageDir, "start");
  const failures = [];
  let dataDir, current;
  function removeData() {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  }
  function interrupted(signal) {
    current?.forceStop();
    removeData();
    process.exit(signal === "SIGINT" ? 130 : 143);
  }
  async function stopPackage() {
    try {
      await current?.stop();
    } finally {
      current = undefined;
    }
  }
  try {
    const port = await availablePort();
    const baseURL = `http://127.0.0.1:${port}`;
    dataDir = mkdtempSync(join(resolve(tmpdir()), "workout-acceptance-"));
    process.once("SIGINT", interrupted);
    process.once("SIGTERM", interrupted);
    async function startPackage() {
      current = launch(start, port, dataDir);
      await current.ready(baseURL);
    }
    await startPackage();
    await exercise({
      baseURL,
      async restart() {
        current.assertRunning();
        await stopPackage();
        await startPackage();
      },
    });
    current.assertRunning();
  } catch (error) {
    failures.push(error.message);
  }

  try {
    await stopPackage();
  } catch (error) {
    failures.push(error.message);
  }
  process.removeListener("SIGINT", interrupted);
  process.removeListener("SIGTERM", interrupted);
  try {
    removeData();
  } catch (error) {
    failures.push(`launcher could not remove scenario data: ${error.message}`);
  }
  if (failures.length) throw new Error(`${name} — ${failures.join("\n")}`);
}
