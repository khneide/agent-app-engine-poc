import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isolatedLaunchCommand } from "./candidate-sandbox.mjs";

const loopback = "127.0.0.1";

async function availablePort(port) {
  const server = createServer();
  try {
    server.listen(port, loopback);
    await once(server, "listening");
  } catch (error) {
    const expected = port ? `loopback port ${port} to be available` : "an available loopback port";
    throw new Error(`launcher expected ${expected}, observed ${error.message}`, { cause: error });
  }
  const address = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

export async function launchPackage({ packageDir, port = 0, dataDir, signal, isolated = false, env = process.env }) {
  signal?.throwIfAborted();
  port = await availablePort(port);
  signal?.throwIfAborted();

  const baseURL = `http://${loopback}:${port}`;
  const command = isolated ? await isolatedLaunchCommand({ packageDir, port, dataDir }) : {
    executable: resolve(packageDir, "start"),
    args: ["--port", String(port), "--data-dir", resolve(dataDir)],
    env,
  };
  const forwardsShutdown = !isolated && [
    env.APP_ENGINE_CANDIDATE_LAUNCHER,
    env.APP_ENGINE_BASE_LAUNCHER,
  ].includes(command.executable);
  signal?.throwIfAborted();
  const child = spawn(command.executable, command.args, {
    cwd: command.cwd,
    env: command.env,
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

  let stopping;
  function stop() {
    stopping ??= (async () => {
      // The engine-owned runner shim forwards the signal once to the sandboxed process.
      if (forwardsShutdown) child.kill("SIGTERM");
      else signalGroup("SIGTERM");
      const stopped = await Promise.race([closed.then(() => true), delay(5000, false, { ref: false })]);
      signalGroup("SIGKILL"); // Stop any remaining workers, even if the foreground launcher exited.
      if (!stopped) {
        await closed;
        throw failure("exit after SIGTERM", "forced shutdown after 5 s");
      }
    })();
    return stopping;
  }

  return {
    baseURL,
    port,
    async ready() {
      const endpoint = baseURL + "/healthz";
      const signals = [ended.signal, AbortSignal.timeout(30_000)];
      if (signal) signals.push(signal);
      const deadline = AbortSignal.any(signals);
      let observed = "no response";
      while (!deadline.aborted) {
        try {
          const response = await fetch(endpoint, { signal: deadline, redirect: "manual" });
          await response.body?.cancel();
          if (response.status === 200 && !deadline.aborted) return;
          observed = `HTTP ${response.status}`;
        } catch (error) {
          if (!deadline.aborted) observed = error.cause?.message ?? error.message;
        }
        await delay(100, undefined, { signal: deadline }).catch(() => {});
      }
      signal?.throwIfAborted();
      throw failure("GET /healthz to return HTTP 200 within 30 s",
        ended.signal.aborted ? ended.signal.reason.message : `readiness timed out (${observed})`);
    },
    assertRunning() {
      if (ended.signal.aborted) throw failure("the package to stay running", ended.signal.reason.message);
    },
    async wait() {
      if (!ended.signal.aborted) await once(ended.signal, "abort");
      if (stopping) return stopping;
      await stop();
      throw failure("the package to stay running", ended.signal.reason.message);
    },
    stop,
    forceStop() { signalGroup("SIGKILL"); },
  };
}
