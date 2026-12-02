import assert from "node:assert/strict";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { workoutFixture } from "./engine-fixture.mjs";
import { expectBrowserTotal, expectHistory, expectMcpTotal, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

async function localPort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

async function withDeployment(command, revisionId, appId, port, exercise) {
  const deployment = command("deploy", "--revision", revisionId, "--app", appId, "--port", String(port));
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

test("deployments of the same revision start empty and preserve records per app", async t => {
  const { build, command, candidateDir } = await workoutFixture(t);
  const { stdout } = await build();
  const result = JSON.parse(stdout);
  assert.equal(result.status, "passed", stdout);
  assert.equal(result.verification.exitCode, 0);
  assert.match(result.verification.stdout, /^PASS Warm-ups stay visible and only working sets contribute to the count$/m);
  const { revisionId, packageDigest } = result;
  assert.ok(revisionId);
  t.diagnostic(`Verified revision ${revisionId} with package digest ${packageDigest}.`);
  await rm(candidateDir, { recursive: true });

  const appId = "first-workout-app";
  const port = await localPort();
  const saved = [["2026-12-04", "overhead press", "7", "working", "52.5 lb"]];
  await withDeployment(command, revisionId, appId, port, baseURL => inBrowser(baseURL, "first deployment", async page => {
    await viewWeek(page, week);
    await expectHistory(page, week, []);
    await expectBrowserTotal(page, week, 0);
    await logSets(page, saved);
  }));

  await withDeployment(command, revisionId, appId, port, async firstURL => {
    const secondPort = await localPort();
    await withDeployment(command, revisionId, "second-workout-app", secondPort, async secondURL => {
      await inBrowser(secondURL, "second app", async page => {
        await viewWeek(page, week);
        await expectHistory(page, week, []);
        await expectBrowserTotal(page, week, 0);
      });
      await expectMcpTotal(secondURL, week, 0, "second app");
      await inBrowser(firstURL, "first app after redeployment", async page => {
        await viewWeek(page, week);
        await expectHistory(page, week, saved);
        await expectBrowserTotal(page, week, 1);
      });
      await expectMcpTotal(firstURL, week, 1, "first app after redeployment");
    });
  });
});
