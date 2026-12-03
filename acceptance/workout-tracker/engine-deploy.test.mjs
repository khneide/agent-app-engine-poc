import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { localPort, withDeployment, workoutFixture } from "./engine-fixture.mjs";
import { expectBrowserTotal, expectHistory, expectMcpTotal, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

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
