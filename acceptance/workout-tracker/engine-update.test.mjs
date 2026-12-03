import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveRevision } from "../../engine/build.mjs";
import { revisePackage } from "../../engine/generate.mjs";
import { digestPackage } from "../../engine/package.mjs";
import { localPort, withDeployment } from "./engine-fixture.mjs";
import { addWorkoutBreakdown, generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";
import { expectUpgradedWorkout, logBaseWorkout } from "./update.mjs";
import { expectBrowserTotal, expectHistory, expectMcpTotal, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

const baseRunner = fileURLToPath(new URL("./check-with-transport", import.meta.url));
const updateRunner = fileURLToPath(new URL("./check-update", import.meta.url));
const revisedSpec = fileURLToPath(new URL("../../examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md", import.meta.url));

test("CLI applies a tested workout update and preserves records across apps and restarts", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const { stateDir, generate, command } = await generationFixture(t);
  const base = await generate({
    runnerPath: baseRunner,
    maxRepairs: 0,
    builder: {
      identity: { provider: "scripted", model: "workout-base" },
      async plan() {
        return { design: "Store workout sets and report weekly working sets.", tasks: ["Create the workout app."] };
      },
      async implement({ workspace }) { await writeWorkoutSource(workspace); },
    },
  });
  assert.equal(base.status, "passed", JSON.stringify(base));
  assert.equal(base.verification.exitCode, 0);

  const app = "used-workout";
  const secondApp = "another-workout";
  const port = await localPort();
  await withDeployment(command, base.revisionId, app, port, baseURL => logBaseWorkout(baseURL, "deployed base"));
  const secondAppSets = [["2026-12-03", "deadlift", "7", "working", "80 kg"]];
  await withDeployment(command, base.revisionId, secondApp, await localPort(), baseURL =>
    inBrowser(baseURL, "second app before the update", page => logSets(page, secondAppSets)));

  const update = await revisePackage({
    stateDir,
    specPath: revisedSpec,
    runnerPath: updateRunner,
    baseRevisionId: base.revisionId,
    maxRepairs: 0,
    builder: {
      identity: { provider: "scripted", model: "workout-update" },
      async plan() {
        return {
          design: "Group the weekly working sets by stored exercise name.",
          tasks: ["Add the breakdown to the browser and MCP weekly totals."],
          interfaceChanges: "Add a browser table and weeklyTotals.workingSetsByExercise while retaining the total.",
          migration: "The exercise names and set types are already stored.",
        };
      },
      async implement({ workspace }) { await addWorkoutBreakdown(workspace); },
    },
  });
  assert.equal(update.status, "passed", JSON.stringify(update));
  assert.equal(update.verification.exitCode, 0);
  assert.match(update.verification.stdout, /^PASS Review records logged before the summary was added$/m);
  assert.equal(update.baseRevisionId, base.revisionId);
  assert.equal(update.attempts[0].basePackageDigest, base.packageDigest);
  assert.notEqual(update.revisionId, base.revisionId);
  assert.notEqual(update.packageDigest, base.packageDigest);
  for (const build of [base, update]) {
    const { packageDir } = await resolveRevision(stateDir, build.revisionId);
    assert.equal(await digestPackage(packageDir), build.packageDigest);
    t.diagnostic(`Verified ${build.revisionId} with package digest ${build.packageDigest}.`);
  }

  await withDeployment(command, update.revisionId, app, port,
    baseURL => expectUpgradedWorkout(baseURL, "after conditional deployment"), { expectedBase: base.revisionId });
  await withDeployment(command, update.revisionId, app, port, async updatedURL => {
    await withDeployment(command, base.revisionId, secondApp, await localPort(), async secondURL => {
      await inBrowser(secondURL, "second app after updating the first", async page => {
        await viewWeek(page, week);
        await expectHistory(page, week, secondAppSets, { exactText: true });
        await expectBrowserTotal(page, week, 1);
      });
      await expectMcpTotal(secondURL, week, 1, "second app after updating the first");
      await expectUpgradedWorkout(updatedURL, "after restarting the updated app");
    });
  });
});
