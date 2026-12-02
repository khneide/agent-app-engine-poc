import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildPackage } from "./build.mjs";
import { deployRevision } from "./deploy.mjs";

const specPath = fileURLToPath(new URL("../examples/workout-tracker/openspec/specs/workout-tracking/spec.md", import.meta.url));
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const exec = promisify(execFile);

async function localPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function fixture(t, runner) {
  const root = await mkdtemp(join(tmpdir(), "engine-deploy-"));
  const deployments = [];
  t.after(async () => {
    await Promise.allSettled(deployments.map(deployment => deployment.stop()));
    await rm(root, { recursive: true, force: true });
  });
  const stateDir = join(root, "state");
  const candidateDir = join(root, "candidate");
  const runnerPath = join(root, "check");
  await mkdir(candidateDir);
  await writeFile(runnerPath, `#!/bin/sh\n${runner}\n`, { mode: 0o700 });
  await writeFile(join(candidateDir, "start"), `#!/usr/bin/env node
const { existsSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { createServer } = require("node:http");
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const dataDir = process.argv[process.argv.indexOf("--data-dir") + 1];
if (existsSync(join(dataDir, "deny-startup"))) {
  console.error("fixture refused to start");
  process.exit(23);
}
process.on("SIGTERM", () => setTimeout(() => {
  writeFileSync(join(dataDir, "stopped"), "SIGTERM");
  process.exit(0);
}, 50));
createServer((request, response) => {
  response.writeHead(request.url === "/healthz" ? 200 : 404).end();
}).listen(port, "127.0.0.1");
`, { mode: 0o700 });
  const build = await buildPackage({ stateDir, specPath, candidateDir, runnerPath });
  let port;
  return {
    build,
    stateDir,
    async deploy(revisionId = build.revisionId, appId = "test-app") {
      port ??= await localPort();
      const deployment = await deployRevision({ stateDir, revisionId, appId, port });
      deployments.push(deployment);
      return deployment;
    },
  };
}

test("deployment rejects an unknown revision and a failed build ID before creating an app", async t => {
  const { build, stateDir } = await fixture(t, "exit 1");
  assert.equal(build.status, "failed");
  for (const id of [build.buildId, `rev-${build.buildId}`, "rev-00000000-0000-4000-8000-000000000000"]) {
    await assert.rejects(exec(process.execPath, [
      cli, "deploy", "--state-dir", stateDir, "--revision", id, "--app", "test-app", "--port", "8090",
    ]), error => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, "");
      assert.deepEqual(JSON.parse(error.stderr), {
        status: "error",
        message: `Unknown or unpublished revision ${JSON.stringify(id)}`,
      });
      return true;
    });
  }
  await assert.rejects(access(join(stateDir, "apps")), { code: "ENOENT" });
});

test("deployment waits for health and shutdown and safely retries the same app", async t => {
  const { build, deploy } = await fixture(t, 'test "$1" = --package && test -x "$2/start"');
  assert.equal(build.status, "passed");

  const original = await deploy();
  const response = await fetch(`${original.baseURL}/healthz`);
  assert.equal(response.status, 200);
  await response.body?.cancel();
  await assert.rejects(deploy(), /deployment in progress or running/);
  await assert.rejects(deploy(undefined, "another-app"), /loopback port \d+ to be available.*EADDRINUSE/);

  const recordPath = join(original.dataDir, "record");
  await writeFile(recordPath, "saved");
  await Promise.all([original.stop(), original.wait()]);
  assert.equal(await readFile(join(original.dataDir, "stopped"), "utf8"), "SIGTERM");

  const denyPath = join(original.dataDir, "deny-startup");
  await writeFile(denyPath, "");
  await assert.rejects(deploy(), /exited with code 23\nfixture refused to start/);
  await rm(denyPath);

  const retry = await deploy();
  assert.equal(retry.dataDir, original.dataDir);
  assert.equal(await readFile(recordPath, "utf8"), "saved");
  await retry.stop();
});
