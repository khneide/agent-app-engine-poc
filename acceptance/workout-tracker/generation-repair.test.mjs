import assert from "node:assert/strict";
import { access, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildDirectory, resolveRevision } from "../../engine/build.mjs";
import { digestPackage } from "../../engine/package.mjs";
import { generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";

test("repair uses the failed workout check and independently verifies the repaired candidate", async t => {
  const { root, stateDir, runnerPath, generate, command } = await generationFixture(t);
  const runnerLog = join(root, "runner-invocations.jsonl");
  const loggingRunner = join(root, "check-with-invocation-log.mjs");
  await writeFile(loggingRunner, `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(runnerLog)}, JSON.stringify({ args, temporaryData: process.env.TMPDIR }) + "\\n");
const run = spawnSync(${JSON.stringify(runnerPath)}, args, { stdio: "inherit" });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
`, { mode: 0o700 });

  const filterPath = "pb_hooks/workouts.js";
  const correct = 'entries.filter(entry => entry.setType === "working")';
  const defect = 'entries.filter(entry => entry.setType === "working" || entry.setType === "warm-up")';
  const expectedFailure = /^FAIL Warm-ups stay visible and only working sets contribute to the count — browser \(before restart\) expected Working sets for 2026-11-30 to be "2", observed "3"$/m;
  const builderCalls = [];
  let receivedFailure;
  const builder = {
    identity: { provider: "scripted", model: "workout-repair-fixture" },
    async plan() {
      builderCalls.push("plan");
      return { design: "Store workout sets and count the working sets per week.", tasks: ["Implement the workout app."] };
    },
    async implement({ workspace }) {
      builderCalls.push("implement");
      await writeWorkoutSource(workspace);
      const file = await workspace.readSource(filterPath);
      assert.equal(file.split(correct).length, 2, "Expected one working-set filter in the fixture");
      await workspace.writeSource(filterPath, file.replace(correct, defect));
    },
    async repair({ workspace, failure }) {
      builderCalls.push("repair");
      receivedFailure = failure;
      assert.equal(failure.attempt, 1);
      assert.match(failure.verification.stderr, expectedFailure);

      const ids = await readdir(join(stateDir, "builds"));
      assert.equal(ids.length, 1);
      const [buildId] = ids;
      const { stdout } = await command("inspect", "--build", buildId);
      const inProgress = JSON.parse(stdout);
      assert.equal(inProgress.attempts.length, 1);
      assert.equal(inProgress.attempts[0].status, "failed");
      assert.equal(inProgress.revisionId, undefined);
      await assert.rejects(resolveRevision(stateDir, `rev-${buildId}`), /Unknown or unpublished revision/);

      const file = await workspace.readSource(filterPath);
      assert.ok(file.includes(defect));
      await workspace.writeSource(filterPath, file.replace(defect, correct));
    },
  };

  const result = await generate({ builder, maxRepairs: 1, runnerPath: loggingRunner });
  assert.equal(result.status, "passed", JSON.stringify(result));
  assert.deepEqual(builderCalls, ["plan", "implement", "repair"]);
  assert.equal(result.packageAttempt, 2);
  assert.deepEqual(result.attempts.map(({ number, status }) => [number, status]), [[1, "failed"], [2, "passed"]]);
  const [failed, passed] = result.attempts;
  assert.equal(failed.verification.exitCode, 1);
  assert.deepEqual(receivedFailure.verification, failed.verification);
  assert.equal(passed.verification.exitCode, 0);
  assert.deepEqual(passed.verification.stdout.trim().split("\n"), [
    "PASS Package starts and restarts (launcher)",
    "PASS A logged set persists across a restart",
    "PASS Warm-ups stay visible and only working sets contribute to the count",
    "PASS A week with no entries has a zero count",
  ]);

  const invocations = (await readFile(runnerLog, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(invocations.length, 2);
  assert.notEqual(invocations[0].temporaryData, invocations[1].temporaryData);
  for (const { args, temporaryData } of invocations) {
    assert.equal(args[0], "--package");
    await assert.rejects(access(temporaryData), { code: "ENOENT" });
  }

  const { stdout } = await command("inspect", "--build", result.buildId);
  assert.deepEqual(JSON.parse(stdout), result);
  const buildDir = buildDirectory(stateDir, result.buildId);
  for (const attempt of result.attempts) {
    assert.deepEqual(JSON.parse(await readFile(join(buildDir, attempt.result), "utf8")), attempt);
    assert.equal(await digestPackage(join(buildDir, attempt.package)), attempt.packageDigest);
  }
  assert.ok((await readFile(join(buildDir, failed.source, filterPath), "utf8")).includes(defect));
  assert.ok((await readFile(join(buildDir, passed.source, filterPath), "utf8")).includes(correct));
  const { packageDir } = await resolveRevision(stateDir, result.revisionId);
  assert.equal(packageDir, join(buildDir, passed.package));
  assert.equal(result.packageDigest, passed.packageDigest);
  assert.notEqual(result.packageDigest, failed.packageDigest);
});
