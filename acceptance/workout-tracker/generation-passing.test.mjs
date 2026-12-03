import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildDirectory, resolveRevision } from "../../engine/build.mjs";
import { digestPackage } from "../../engine/package.mjs";
import { localPort, withDeployment } from "./engine-fixture.mjs";
import { generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";
import { expectHistory, expectMcpTotal, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

test("generation publishes the exact first passing package and deploys it without the source workspace", async t => {
  const { stateDir, runnerPath, generate, command } = await generationFixture(t);
  const builder = {
    identity: { provider: "scripted", model: "workout-example" },
    async plan({ workspace }) {
      assert.deepEqual(await workspace.listSource(), []);
      return { design: "Store workout sets in PocketBase and render history through HTMX.", tasks: ["Create workout app."] };
    },
    async implement({ workspace }) { await writeWorkoutSource(workspace); },
    async repair() { assert.fail("The first candidate should pass."); },
  };

  const result = await generate({ builder });
  assert.equal(result.status, "passed", JSON.stringify(result));
  assert.equal(result.packageAttempt, 1);
  assert.equal(result.attempts.length, 1);
  const [attempt] = result.attempts;
  assert.equal(attempt.number, 1);
  assert.equal(attempt.status, "passed");
  assert.equal(attempt.infrastructure, false);
  assert.equal(attempt.verification.exitCode, 0);
  assert.deepEqual(attempt.verification.stdout.trim().split("\n"), [
    "PASS Package starts and restarts (launcher)",
    "PASS A logged set persists across a restart",
    "PASS Warm-ups stay visible and only working sets contribute to the count",
    "PASS A week with no entries has a zero count",
  ]);
  assert.equal(result.runtime.pocketbase.version, "0.40.6");
  assert.equal(result.runtime.htmx.version, "4.0.2");
  const checkDigest = createHash("sha256").update(await readFile(runnerPath)).digest("hex");
  assert.equal(result.runner.entryDigest, `sha256:${checkDigest}`);

  const buildDir = buildDirectory(stateDir, result.buildId);
  await rm(join(buildDir, "workspace"), { recursive: true });
  await rm(join(buildDir, "runtime-assets"), { recursive: true });
  const { stdout } = await command("inspect", "--build", result.buildId);
  assert.deepEqual(JSON.parse(stdout), result);
  assert.deepEqual(JSON.parse(await readFile(join(buildDir, attempt.result), "utf8")), attempt);
  assert.equal(await digestPackage(join(buildDir, attempt.source)), attempt.sourceDigest);
  const { packageDir } = await resolveRevision(stateDir, result.revisionId);
  assert.equal(packageDir, join(buildDir, attempt.package));
  assert.equal(await digestPackage(packageDir), result.packageDigest);
  assert.equal(result.packageDigest, attempt.packageDigest);
  for (const name of result.sourceFiles) {
    assert.deepEqual(await readFile(join(packageDir, name)), await readFile(join(buildDir, attempt.source, name)));
  }

  const port = await localPort();
  const app = "generated-workout";
  const saved = [["2026-12-04", "overhead press", "7", "working", "52.5 lb"]];
  await withDeployment(command, result.revisionId, app, port, async baseURL => {
    await expectMcpTotal(baseURL, week, 0, "new generated deployment");
    await inBrowser(baseURL, "new generated deployment", async page => {
      await viewWeek(page, week);
      await expectHistory(page, week, []);
      await logSets(page, saved);
    });
  });
  await withDeployment(command, result.revisionId, app, port, async baseURL => {
    await expectMcpTotal(baseURL, week, 1, "reopened generated deployment");
    await inBrowser(baseURL, "reopened generated deployment", async page => {
      await viewWeek(page, week);
      await expectHistory(page, week, saved);
    });
  });
});
