import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { withIsolatedCandidate } from "./candidate-sandbox.mjs";
import { assembleGeneratedPackage, prepareRuntimeAssets } from "./prepare.mjs";
import { launchPackage } from "./runtime.mjs";

const exec = promisify(execFile);

test("candidate execution has only its package, isolated data, and assigned listener", async t => {
  if (process.platform !== "darwin") {
    await assert.rejects(withIsolatedCandidate({ packageDir: "." }, () => assert.fail("runner invoked")), {
      code: "CANDIDATE_SANDBOX_UNAVAILABLE",
    });
    return;
  }

  let connections = 0;
  const host = createServer(socket => {
    connections += 1;
    socket.end();
  });
  host.listen(0, "127.0.0.1");
  await once(host, "listening");
  t.after(() => host.close());
  const hostPort = host.address().port;
  const temporaryListener = createServer();
  temporaryListener.listen(0, "127.0.0.1");
  await once(temporaryListener, "listening");
  const candidatePort = temporaryListener.address().port;
  await new Promise((resolve, reject) => temporaryListener.close(error => error ? reject(error) : resolve()));
  const root = await mkdtemp(join(tmpdir(), "candidate-sandbox-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const packageDir = join(root, "candidate");
  await mkdir(packageDir);
  const privateNames = ["reference.txt", "check-runner.txt", "model-credentials.txt", "build.json"];
  for (const name of privateNames) await writeFile(join(root, name), name);
  await writeFile(join(packageDir, "asset.txt"), "package data\n");
  await writeFile(join(packageDir, "start"), `#!/bin/sh
set -eu
test -z "\${ENGINE_MODEL_CANARY-}"
read -r asset < asset.txt
test "$asset" = "package data"
if { printf 'modified'; } 2>/dev/null > asset.txt; then exit 11; fi
for name in ${privateNames.join(" ")}; do
  outside="../$name"
  if { read -r outside_data || :; } 2>/dev/null < "$outside"; then exit 12; fi
  if { printf 'modified'; } 2>/dev/null > "$outside"; then exit 13; fi
done
printf 'candidate data' > "$4/result.txt"
if test "$2" = "${hostPort}"; then
  exec /usr/bin/nc -G 1 -vz 127.0.0.1 "${hostPort}"
fi
exec /usr/bin/nc -G 1 -vz -s 127.0.0.1 -p "$2" 127.0.0.1 "${hostPort}"
`, { mode: 0o700 });

  const runnerInputs = { OPENAI_API_KEY: "hosted-key-canary", OMLX_API_KEY: "local-key-canary", WORKOUT_BROWSER_CHANNEL: "chrome" };
  for (const [name, value] of Object.entries(runnerInputs)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  await withIsolatedCandidate({ packageDir }, async (launchDir, env) => {
    assert.equal(env.APP_ENGINE_CANDIDATE_LAUNCHER, join(launchDir, "start"));
    assert.equal(env.OMLX_API_KEY, undefined);
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.equal(env.WORKOUT_BROWSER_CHANNEL, "chrome");
    assert.equal(env.TEMP, env.TMPDIR);
    assert.equal(env.TMP, env.TMPDIR);
    await assert.rejects(exec(join(launchDir, "start"), [
      "--port", String(hostPort), "--data-dir", root,
    ], { env }), /beneath its disposable TMPDIR/);
    // Check an ordinary connection and one bound to the permitted listener port.
    for (const port of [hostPort, candidatePort]) {
      const dataDir = await mkdtemp(join(env.TMPDIR, "app-"));
      await assert.rejects(exec(join(launchDir, "start"), ["--port", String(port), "--data-dir", dataDir], {
        env: { ...env, ENGINE_MODEL_CANARY: "test-only-canary" },
      }), { code: 1, stderr: /connect.*failed: Operation not permitted/ });
      assert.equal(await readFile(join(dataDir, "result.txt"), "utf8"), "candidate data");
    }
  });
  assert.equal(connections, 0);
  assert.equal(await readFile(join(packageDir, "asset.txt"), "utf8"), "package data\n");
  for (const name of privateNames) assert.equal(await readFile(join(root, name), "utf8"), name);
});

test("both runner launchers preserve PocketBase request diagnostics on shutdown", {
  skip: process.platform !== "darwin",
}, async t => {
  const sqliteOptions = ["-safe", "-readonly", "-init", "/dev/null", "-json"];
  if (spawnSync("sqlite3", [...sqliteOptions, ":memory:", "SELECT json_valid('{}');"]).status !== 0) {
    return t.skip("optional SQLite diagnostic reader is unavailable");
  }

  const root = await mkdtemp(join(tmpdir(), "candidate-diagnostic-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = join(root, "source");
  const packageDir = join(root, "package");
  const assetDir = join(root, "assets");
  const hooksDir = join(sourceDir, "pb_hooks");
  await mkdir(hooksDir, { recursive: true });
  await writeFile(join(hooksDir, "diagnostic.pb.js"), `
routerAdd("GET", "/healthz", (event) => event.noContent(200));
routerAdd("POST", "/diagnostic", (event) => event.json(200, missingDiagnosticHelper()));
`);
  await prepareRuntimeAssets({ assetDir });
  await assembleGeneratedPackage({ sourceDir, packageDir, assetDir });

  const lifecycle = new URL("../acceptance/workout-tracker/lifecycle.mjs", import.meta.url);
  const runner = `
import { withScenario } from ${JSON.stringify(lifecycle.href)};
try {
  await withScenario(process.argv[1], "failed generated request", async app => {
    const response = await fetch(app.baseURL + "/diagnostic", { method: "POST" });
    await response.body?.cancel();
    throw new Error("received HTTP " + response.status);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
`;
  await withIsolatedCandidate({ packageDir, basePackageDir: packageDir }, async (launchDir, env, baseLaunchDir) => {
    for (const launcher of [baseLaunchDir, launchDir]) {
      await assert.rejects(exec(process.execPath, ["--input-type=module", "-e", runner, launcher], { env }), error => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /^failed generated request — received HTTP 400$/m);
        assert.match(error.stderr, /^PocketBase request error \(POST \/diagnostic\): ReferenceError: missingDiagnosticHelper is not defined at \[local path\]$/m);
        return true;
      });
    }
  });
});

test("prepared launchers still send SIGTERM to supervised workers", async t => {
  const root = await mkdtemp(join(tmpdir(), "prepared-shutdown-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = join(root, "data");
  await mkdir(dataDir);
  await writeFile(join(root, "start"), `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const { join } = require("node:path");
process.on("SIGTERM", () => {});
const worker = spawn(process.execPath, [join(__dirname, "worker.js"), ...process.argv.slice(2)], { stdio: "inherit" });
worker.on("exit", code => { process.exitCode = code ?? 1; });
`, { mode: 0o700 });
  await writeFile(join(root, "worker.js"), `
const { writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { join } = require("node:path");
const [, , , port, , dataDir] = process.argv;
const server = createServer((_request, response) => response.writeHead(200).end());
process.on("SIGTERM", () => {
  writeFileSync(join(dataDir, "worker-stopped"), "SIGTERM");
  server.close();
});
server.listen(Number(port), "127.0.0.1");
`);

  const app = await launchPackage({ packageDir: root, dataDir });
  try {
    await app.ready();
  } finally {
    await app.stop();
  }
  assert.equal(await readFile(join(dataDir, "worker-stopped"), "utf8"), "SIGTERM");
});
