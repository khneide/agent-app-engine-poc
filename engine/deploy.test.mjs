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
import { buildDirectory, buildPackage, writeBuildRecord } from "./build.mjs";
import { DeploymentConflictError, deployRevision } from "./deploy.mjs";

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
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { createServer } = require("node:http");
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const dataDir = process.argv[process.argv.indexOf("--data-dir") + 1];
const label = readFileSync(join(__dirname, "label"), "utf8");
if (existsSync(join(dataDir, "deny-startup"))) {
  console.error("fixture refused to start");
  process.exit(23);
}
process.on("SIGTERM", () => setTimeout(() => {
  writeFileSync(join(dataDir, "stopped"), "SIGTERM");
  process.exit(0);
}, 50));
createServer((request, response) => {
  if (request.url === "/healthz") return response.writeHead(200).end();
  if (request.url === "/revision") return response.writeHead(200).end(label);
  if (request.url === "/record") return response.writeHead(200).end(readFileSync(join(dataDir, "record")));
  response.writeHead(404).end();
}).listen(port, "127.0.0.1");
`, { mode: 0o700 });
  async function publish(label, baseRevisionId) {
    await writeFile(join(candidateDir, "label"), label);
    const build = await buildPackage({ stateDir, specPath, candidateDir, runnerPath });
    if (baseRevisionId) {
      assert.equal(build.status, "passed");
      // Exercise deployment against the same lineage metadata as a revision build.
      await writeBuildRecord(buildDirectory(stateDir, build.buildId), { ...build, baseRevisionId });
    }
    return build;
  }

  const build = await publish("original");
  let port;
  return {
    build,
    publish,
    stateDir,
    async deploy(revisionId = build.revisionId, appId = "test-app", expectedBase) {
      port ??= await localPort();
      const deployment = await deployRevision({ stateDir, revisionId, appId, port, expectedBase });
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

test("a conditional deployment requires an existing target and a child of its base", async t => {
  const { build, deploy, publish, stateDir } = await fixture(t, "exit 0");
  const base = build.revisionId;
  const child = (await publish("child", base)).revisionId;
  const unparented = (await publish("prepared")).revisionId;
  const unrelated = (await publish("unrelated", unparented)).revisionId;
  const appId = "test-app";
  const appDir = join(stateDir, "apps", appId);

  await assert.rejects(deploy(child, appId, base), /has no deployed revision/);
  await assert.rejects(access(appDir), { code: "ENOENT" });

  const original = await deploy();
  const record = join(original.dataDir, "record");
  await writeFile(record, "saved under the base");
  await assert.rejects(deploy(child, appId, base), /deployment in progress or running/);
  await original.stop();

  await assert.rejects(deploy(child), /Specify the expected base/);
  await assert.rejects(deploy(unparented, appId, base), /has no recorded base/);
  await assert.rejects(deploy(unrelated, appId, base), /was built from .*The update must be built from/);
  assert.equal((await readFile(join(appDir, "revision"), "utf8")).trim(), base);
  assert.equal(await readFile(record, "utf8"), "saved under the base");

  const updated = await deploy(child, appId, base);
  assert.equal(updated.dataDir, original.dataDir);
  assert.equal(await (await fetch(`${updated.baseURL}/revision`)).text(), "child");
  await updated.stop();
  const reapplied = await deploy(child);
  assert.equal(await (await fetch(`${reapplied.baseURL}/record`)).text(), "saved under the base");
});

test("a stale conditional deployment reports a conflict while the winner keeps serving", async t => {
  const { build, deploy, publish, stateDir } = await fixture(t, "exit 0");
  const base = build.revisionId;
  const appId = "test-app";
  const original = await deploy();
  await writeFile(join(original.dataDir, "record"), "saved under the base");
  await original.stop();

  const first = await publish("first", base);
  const second = await publish("second", base);
  const results = await Promise.allSettled([deploy(first.revisionId, appId, base), deploy(second.revisionId, appId, base)]);
  const winners = results.filter(result => result.status === "fulfilled");
  assert.equal(winners.length, 1);
  const winner = winners[0].value;
  const lost = results.find(result => result.status === "rejected");
  if (!(lost.reason instanceof DeploymentConflictError)) {
    assert.match(lost.reason.message, /deployment in progress or running/);
  }

  const winnerIsFirst = winner.revisionId === first.revisionId;
  const other = winnerIsFirst ? second : first;
  const assertWinnerServing = async () => {
    assert.equal((await readFile(join(stateDir, "apps", appId, "revision"), "utf8")).trim(), winner.revisionId);
    const current = await fetch(`${original.baseURL}/revision`);
    assert.equal(current.status, 200);
    assert.equal(await current.text(), winnerIsFirst ? "first" : "second");
    assert.equal(await (await fetch(`${original.baseURL}/record`)).text(), "saved under the base");
  };
  await assertWinnerServing();

  await assert.rejects(exec(process.execPath, [
    cli, "deploy", "--state-dir", stateDir, "--revision", other.revisionId, "--app", appId,
    "--port", new URL(original.baseURL).port, "--expected-base", base,
  ]), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.deepEqual(JSON.parse(error.stderr), {
      status: "conflict", appId, expectedBase: base, currentRevision: winner.revisionId,
    });
    return true;
  });
  await assertWinnerServing();

  await winner.stop();
  await assert.rejects(deploy(winner.revisionId, appId, base), {
    name: "DeploymentConflictError", appId, expectedBase: base, currentRevision: winner.revisionId,
  });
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
