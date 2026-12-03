import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../../engine/cli.mjs", import.meta.url));
const example = new URL("../../examples/workout-tracker/", import.meta.url);
const reference = fileURLToPath(new URL("reference", example));
const spec = fileURLToPath(new URL("openspec/specs/workout-tracking/spec.md", example));
const runner = fileURLToPath(new URL("./check", import.meta.url));

export async function workoutFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "workout-engine-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const candidateDir = join(root, "candidate");
  const referenceData = join(reference, "pb_data");
  await cp(reference, candidateDir, { recursive: true, filter: source => source !== referenceData });

  function command(name, ...args) {
    return exec(process.execPath, [cli, name, "--state-dir", stateDir, ...args], { cwd: root });
  }

  function build() {
    return command("build", "--spec", spec, "--package", candidateDir, "--runner", runner);
  }

  return { root, stateDir, candidateDir, build, command };
}

export async function localPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

export async function withDeployment(command, revisionId, appId, port, exercise, { expectedBase } = {}) {
  const args = ["--revision", revisionId, "--app", appId, "--port", String(port)];
  if (expectedBase !== undefined) args.push("--expected-base", expectedBase);
  const deployment = command("deploy", ...args);
  const { child } = deployment;
  const output = createInterface({ input: child.stdout });
  const finished = deployment.then(() => true, () => true);
  let sentSignal;
  try {
    const ready = await Promise.race([
      once(output, "line").then(([line]) => JSON.parse(line)),
      deployment.then(() => assert.fail(`Deployment of ${appId} exited before reporting readiness`)),
      delay(40_000, null, { ref: false }),
    ]);
    assert.ok(ready, `Deployment of ${appId} did not report readiness within 40 s`);
    assert.equal(ready.status, "ready");
    assert.equal(ready.appId, appId);
    assert.equal(ready.revisionId, revisionId);
    assert.equal(ready.baseURL, `http://127.0.0.1:${port}`);
    await exercise(ready.baseURL);
  } finally {
    output.close();
    sentSignal = child.kill("SIGTERM");
    if (!await Promise.race([finished, delay(10_000, false, { ref: false })])) {
      child.kill("SIGKILL");
      await finished;
      assert.fail(`Deployment of ${appId} did not exit within 10 s after SIGTERM`);
    }
  }
  await deployment;
  assert.ok(sentSignal, `Deployment of ${appId} exited before SIGTERM`);
}
