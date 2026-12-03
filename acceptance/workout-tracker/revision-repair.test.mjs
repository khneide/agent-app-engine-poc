import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildDirectory, resolveRevision } from "../../engine/build.mjs";
import { withIsolatedCandidate } from "../../engine/candidate-sandbox.mjs";
import { revisePackage } from "../../engine/generate.mjs";
import { digestPackage } from "../../engine/package.mjs";
import { addWorkoutBreakdown, generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";

const exec = promisify(execFile);
const runner = fileURLToPath(new URL("./check-update", import.meta.url));
const revisedSpec = fileURLToPath(new URL("../../examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md", import.meta.url));
const originalChecks = [
  "PASS Package starts and restarts (launcher)",
  "PASS A logged set persists across a restart",
  "PASS Warm-ups stay visible and only working sets contribute to the count",
  "PASS A week with no entries has a zero count",
  "PASS MCP handles GET and rejects invalid origins",
];
const upgradeChecks = [
  "PASS Review records logged before the summary was added",
  "PASS A later working set contributes to the same exercise",
  "PASS A week has no working sets",
];

const workouts = "pb_hooks/workouts.js";
const markerMigration = "pb_migrations/1796238902_add_summary_marker.js";
const save = "    app.save(record);";
const saveWithMarker = '    record.set("counted_by_summary", true);\n    app.save(record);';
const weekFilter = "date >= {:start} && date <= {:end}";
const newRecordFilter = weekFilter + " && counted_by_summary = true";

async function hideEarlierSets(workspace) {
  await workspace.writeSource(markerMigration, `migrate(app => {
    const sets = app.findCollectionByNameOrId("workout_sets");
    sets.fields.add(new BoolField({ name: "counted_by_summary" }));
    app.save(sets);
}, app => {
    const sets = app.findCollectionByNameOrId("workout_sets");
    sets.fields.removeByName("counted_by_summary");
    app.save(sets);
});
`);
  await workspace.replaceSource(workouts, save, saveWithMarker);
  await workspace.replaceSource(workouts, weekFilter, newRecordFilter);
}

async function expectFreshBreakdown(packageDir) {
  const lifecycle = new URL("./lifecycle.mjs", import.meta.url);
  const update = new URL("./update.mjs", import.meta.url);
  const script = `
import { withScenario } from ${JSON.stringify(lifecycle.href)};
import { expectUpgradedWorkout, logBaseWorkout } from ${JSON.stringify(update.href)};
await withScenario(process.argv[1], "Fresh install with the same candidate", async ({ baseURL }) => {
  await logBaseWorkout(baseURL, "fresh install");
  await expectUpgradedWorkout(baseURL, "fresh install");
});
`;
  await withIsolatedCandidate({ packageDir }, (launcher, env) => (
    exec(process.execPath, ["--input-type=module", "-e", script, launcher], { env })
  ));
}

test("revision checks keep the base history visible and publish only the passing repair", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const { root, stateDir, command, generate } = await generationFixture(t);
  const base = await generate({
    maxRepairs: 0,
    builder: {
      identity: { provider: "scripted", model: "workout-base" },
      async plan() {
        return { design: "Store and report all workout sets.", tasks: ["Implement the workout app."] };
      },
      async implement({ workspace }) { await writeWorkoutSource(workspace); },
    },
  });
  assert.equal(base.status, "passed", JSON.stringify(base));
  const baseAttempt = base.attempts[0];

  const invocationLog = join(root, "update-runner-invocations.jsonl");
  const trackingRunner = join(root, "track-update-check.mjs");
  await writeFile(trackingRunner, `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(invocationLog)}, JSON.stringify({ args, temporaryData: process.env.TMPDIR }) + "\\n");
const check = spawnSync(${JSON.stringify(runner)}, args, { stdio: "inherit" });
if (check.error) throw check.error;
process.exitCode = check.status ?? 1;
`, { mode: 0o700 });

  const calls = [];
  let receivedFailure;
  const builder = {
    identity: { provider: "scripted", model: "workout-revision" },
    async plan() {
      calls.push("plan");
      return {
        design: "Count working sets by stored exercise name.",
        tasks: ["Expose the breakdown in the browser and weeklyTotals."],
        interfaceChanges: "Add a UI table and the workingSetsByExercise property to MCP weeklyTotals.",
        migration: "Existing exercise names and set types supply every value in the new breakdown.",
      };
    },
    async implement({ workspace }) {
      calls.push("implement");
      await addWorkoutBreakdown(workspace);
      await hideEarlierSets(workspace);
    },
    async repair({ workspace, failure }) {
      calls.push("repair");
      receivedFailure = failure;
      await workspace.deleteSource(markerMigration);
      await workspace.replaceSource(workouts, saveWithMarker, save);
      await workspace.replaceSource(workouts, newRecordFilter, weekFilter);
    },
  };
  const options = { stateDir, specPath: revisedSpec, runnerPath: trackingRunner, baseRevisionId: base.revisionId, builder };

  function expectOldRecordsMissing(attempt) {
    assert.equal(attempt.status, "failed");
    assert.equal(attempt.infrastructure, false);
    assert.equal(attempt.basePackageDigest, base.packageDigest);
    assert.equal(attempt.verification.exitCode, 1);
    assert.deepEqual(attempt.verification.stdout.trim().split("\n"), originalChecks);
    assert.match(attempt.verification.stderr, /^FAIL Workout update over stored data — browser \(after upgrade\) expected history for 2026-11-30 .* observed \[\]$/m);
  }

  const rejected = await revisePackage({ ...options, maxRepairs: 0 });
  assert.equal(rejected.status, "failed", JSON.stringify(rejected));
  assert.equal(rejected.revisionId, undefined);
  assert.deepEqual(calls, ["plan", "implement"]);
  assert.equal(rejected.attempts.length, 1);
  const [rejectedAttempt] = rejected.attempts;
  expectOldRecordsMissing(rejectedAttempt);
  const reopened = await command("inspect", "--build", rejected.buildId);
  assert.deepEqual(JSON.parse(reopened.stdout), rejected);
  await assert.rejects(resolveRevision(stateDir, `rev-${rejected.buildId}`), /Unknown or unpublished revision/);
  const rejectedDir = join(buildDirectory(stateDir, rejected.buildId), rejectedAttempt.package);
  assert.equal(await digestPackage(rejectedDir), rejectedAttempt.packageDigest);
  await expectFreshBreakdown(rejectedDir);

  calls.length = 0;
  const updated = await revisePackage({ ...options, maxRepairs: 1 });
  assert.equal(updated.status, "passed", JSON.stringify(updated));
  assert.deepEqual(calls, ["plan", "implement", "repair"]);
  assert.equal(updated.baseRevisionId, base.revisionId);
  assert.equal(updated.basePackageDigest, base.packageDigest);
  assert.equal(updated.baseSourceDigest, baseAttempt.sourceDigest);
  assert.equal(updated.packageAttempt, 2);
  assert.equal(updated.attempts.length, 2);
  const [first, repaired] = updated.attempts;
  expectOldRecordsMissing(first);
  assert.equal(receivedFailure.attempt, first.number);
  assert.deepEqual(receivedFailure.verification, first.verification);
  assert.equal(repaired.status, "passed");
  assert.equal(repaired.basePackageDigest, base.packageDigest);
  assert.equal(repaired.verification.exitCode, 0);
  assert.deepEqual(repaired.verification.stdout.trim().split("\n"), [...originalChecks, ...upgradeChecks]);
  assert.deepEqual(updated.verification, repaired.verification);
  const inspectedUpdate = await command("inspect", "--build", updated.buildId);
  assert.deepEqual(JSON.parse(inspectedUpdate.stdout), updated);

  const invocations = (await readFile(invocationLog, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(invocations.length, 3);
  assert.equal(new Set(invocations.map(call => call.temporaryData)).size, 3);
  for (const { args, temporaryData } of invocations) {
    assert.equal(args.length, 4);
    assert.equal(args[0], "--package");
    assert.equal(args[2], "--base-package");
    assert.notEqual(args[1], args[3]);
    await assert.rejects(access(temporaryData), { code: "ENOENT" });
  }

  const updatedBuild = buildDirectory(stateDir, updated.buildId);
  for (const attempt of updated.attempts) {
    const saved = JSON.parse(await readFile(join(updatedBuild, attempt.result), "utf8"));
    assert.deepEqual(saved, attempt);
    assert.equal(await digestPackage(join(updatedBuild, saved.package)), attempt.packageDigest);
  }
  const current = await resolveRevision(stateDir, updated.revisionId);
  assert.equal(current.packageDir, join(updatedBuild, repaired.package));
  assert.equal(updated.packageDigest, repaired.packageDigest);
  assert.notEqual(updated.packageDigest, first.packageDigest);
  assert.equal(await digestPackage(join(buildDirectory(stateDir, base.buildId), baseAttempt.source)), baseAttempt.sourceDigest);
  assert.equal(await digestPackage((await resolveRevision(stateDir, base.revisionId)).packageDir), base.packageDigest);
});
