import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { generatePackage } from "./generate.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const workoutSpec = new URL("../examples/workout-tracker/openspec/specs/workout-tracking/spec.md", import.meta.url);

async function submissionFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "app-engine-generation-submission-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const specPath = join(root, "input.md");
  const runnerPath = join(root, "runner.mjs");
  const runnerMarker = join(root, "runner-invoked");
  await writeFile(runnerPath, `#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
await writeFile(${JSON.stringify(runnerMarker)}, "runner started");
`, { mode: 0o755 });
  return { root, stateDir, specPath, runnerPath, runnerMarker };
}

test("generation rejects a malformed submission before creating a build, calling a builder or invoking the runner", async t => {
  const { root, stateDir, specPath, runnerPath, runnerMarker } = await submissionFixture(t);
  await writeFile(specPath, `# Notes Specification

## Purpose

Keep notes in a durable list for future reference.

## Requirements

### Requirement: Store a note
The application SHALL store a note.
`);
  const impossible = () => assert.fail("The builder received an invalid submission");
  const builder = { plan: impossible, implement: impossible, repair: impossible };
  const result = await generatePackage({ stateDir, specPath, runnerPath, builder });
  assert.equal(result.status, "invalid");
  assert.ok(result.diagnostics.some(issue => issue.level === "ERROR"
    && issue.path.includes("scenarios")
    && issue.message.includes("Requirement must have at least one scenario")));

  await assert.rejects(exec(process.execPath, [cli, "generate", "--state-dir", stateDir,
    "--spec", specPath, "--runner", runnerPath, "--max-repairs", "0"], { cwd: root }), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stderr, "");
    assert.deepEqual(JSON.parse(error.stdout), result);
    return true;
  });
  await assert.rejects(access(stateDir), { code: "ENOENT" });
  await assert.rejects(access(runnerMarker), { code: "ENOENT" });
});

test("the builder and a later inspection use the accepted spec after the caller edits the original", async t => {
  const { root, stateDir, specPath, runnerPath, runnerMarker } = await submissionFixture(t);
  const submitted = Buffer.from((await readFile(workoutSpec, "utf8")).replace(/\r?\n/g, "\r\n"));
  await writeFile(specPath, submitted);
  let planned = 0;
  const question = "Which date determines the week for a set recorded across midnight?";
  const builder = {
    identity: { provider: "scripted", model: "submission-fixture" },
    async plan({ workspace }) {
      planned += 1;
      await writeFile(specPath, "The caller edited the original spec.\n");
      assert.equal(workspace.inputs.spec, submitted.toString("utf8"));
      return { question };
    },
    implement: () => assert.fail("Clarification should stop implementation"),
    repair: () => assert.fail("Clarification should stop before repair"),
  };
  const result = await generatePackage({ stateDir, specPath, runnerPath, builder });
  assert.equal(planned, 1);
  assert.equal(result.question, question);
  assert.ok(result.buildId);
  assert.deepEqual(await readdir(join(stateDir, "builds")), [result.buildId]);

  const { stdout } = await exec(process.execPath, [cli, "inspect", "--state-dir", stateDir,
    "--build", result.buildId, "--spec"], { cwd: root, encoding: "buffer" });
  assert.deepEqual(stdout, submitted);
  await assert.rejects(access(runnerMarker), { code: "ENOENT" });
});

test("the generation entry points reject invalid or unsafe repair counts", async t => {
  const { root, stateDir, specPath, runnerPath } = await submissionFixture(t);
  for (const maxRepairs of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(generatePackage({ stateDir, specPath, runnerPath, maxRepairs }), /repair limit/);
  }
  for (const value of ["-1", "1.5", "1e2", "", "9007199254740992"]) {
    await assert.rejects(exec(process.execPath, [cli, "generate", "--state-dir", stateDir,
      "--spec", specPath, "--runner", runnerPath, `--max-repairs=${value}`], { cwd: root }), error => {
      assert.equal(error.code, 1);
      assert.match(JSON.parse(error.stderr).message, /max-repairs|repair limit/);
      return true;
    });
  }
  await assert.rejects(access(stateDir), { code: "ENOENT" });
});
