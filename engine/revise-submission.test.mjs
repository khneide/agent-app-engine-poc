import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildDirectory, candidatePackageDirectory, publishRevision, recordSubmission } from "./build.mjs";
import { revisePackage } from "./generate.mjs";
import { digestPackage } from "./package.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const workout = new URL("../examples/workout-tracker/", import.meta.url);
const baseSpec = new URL("openspec/specs/workout-tracking/spec.md", workout);
const updateSpec = new URL("revisions/by-exercise/openspec/specs/workout-tracking/spec.md", workout);
const sourceFile = "pb_hooks/app.pb.js";
const passingSource = "// source from the passing attempt\n";
const unknownRevision = "rev-10000000-0000-4000-8000-000000000000";

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "app-engine-revision-submission-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const specPath = join(root, "revised.md");
  const runnerPath = join(root, "runner.mjs");
  const runnerMarker = join(root, "runner-invoked");
  const spec = await readFile(updateSpec);
  await writeFile(specPath, spec);
  await writeFile(runnerPath, `#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
await writeFile(${JSON.stringify(runnerMarker)}, "runner started");
`, { mode: 0o755 });
  const options = { stateDir, specPath, runnerPath, maxRepairs: 0 };
  const run = (command, args) => exec(process.execPath, [cli, command, "--state-dir", stateDir, ...args], { cwd: root });
  const revise = (baseRevisionId) => run("revise", ["--base-revision", baseRevisionId, "--spec", specPath, "--runner", runnerPath]);
  return { options, spec, runnerMarker, run, revise };
}

async function storedBase(stateDir, packageAttempt) {
  const { buildId } = await recordSubmission({ stateDir, specPath: fileURLToPath(baseSpec) });
  const buildDir = buildDirectory(stateDir, buildId);
  const packageDir = candidatePackageDirectory(buildDir, packageAttempt);
  const start = join(packageDir, "start");
  await mkdir(packageDir, { recursive: true });
  await writeFile(start, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const packageDigest = await digestPackage(packageDir);
  const verification = { exitCode: 0, signal: null, stdout: "PASS fixture\n", stderr: "" };
  const candidate = { status: "passed", packageDigest, verification };
  let evidence, source, sourceDigest;
  if (packageAttempt !== undefined) {
    const attemptDir = dirname(packageDir);
    source = join(attemptDir, "source");
    await mkdir(source, { mode: 0o700 });
    await mkdir(dirname(join(source, sourceFile)));
    await writeFile(join(source, sourceFile), passingSource);
    sourceDigest = await digestPackage(source);
    evidence = { attempts: [
      { number: 1, status: "failed" },
      { number: packageAttempt, status: "passed", packageDigest, sourceDigest },
    ] };
    await mkdir(join(buildDir, "workspace", "source", "pb_hooks"), { recursive: true });
    await writeFile(join(buildDir, "workspace", "source", sourceFile), "// mutable workspace\n");
  }
  const { revisionId } = await publishRevision({ stateDir, buildId, candidate, attempt: packageAttempt, evidence });
  return { revisionId, start, source, packageDigest, sourceDigest };
}

test("revise validates the specification before resolving a base or invoking the builder and runner", async t => {
  const { options, runnerMarker, revise } = await setup(t);
  await writeFile(options.specPath, "# Incomplete specification\n");
  const forbidden = () => assert.fail("The builder received an invalid submission");
  const result = await revisePackage({ ...options, baseRevisionId: unknownRevision, builder: {
    plan: forbidden, implement: forbidden, repair: forbidden,
  } });
  assert.equal(result.status, "invalid");
  assert.ok(result.diagnostics.some(issue => issue.level === "ERROR"));
  await assert.rejects(revise(unknownRevision), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stderr, "");
    assert.deepEqual(JSON.parse(error.stdout), result);
    return true;
  });
  await assert.rejects(access(options.stateDir), { code: "ENOENT" });
  await assert.rejects(access(runnerMarker), { code: "ENOENT" });
});

test("revise seeds a private workspace from the source of the published Milestone 3 attempt", async t => {
  const { options, spec, runnerMarker, run } = await setup(t);
  const base = await storedBase(options.stateDir, 2);
  const result = await revisePackage({
    ...options,
    baseRevisionId: base.revisionId,
    builder: {
      identity: { provider: "scripted", model: "revision-fixture" },
      async plan({ workspace }) {
        assert.equal(await digestPackage(workspace.sourceDir), base.sourceDigest);
        assert.equal(await workspace.readSource(sourceFile), passingSource);
        assert.equal(workspace.inputs.spec, spec.toString("utf8"));
        return { design: "Use the existing schema and update the summary.", tasks: ["Edit the summary."] };
      },
      async implement({ workspace }) {
        await workspace.replaceSource(sourceFile, "passing attempt", "new revision");
        throw new Error("Stop after confirming the source edit");
      },
      repair() { assert.fail("Implementation stopped before repair"); },
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.stage, "implementation");
  assert.match(result.message, /Stop after confirming the source edit/);
  assert.equal(result.baseRevisionId, base.revisionId);
  assert.equal(result.baseSourceDigest, base.sourceDigest);
  assert.equal(result.basePackageDigest, base.packageDigest);
  assert.equal(result.revisionId, undefined);
  const buildDir = buildDirectory(options.stateDir, result.buildId);
  assert.equal(await readFile(join(buildDir, result.workspace, sourceFile), "utf8"), "// source from the new revision\n");
  assert.equal(await digestPackage(base.source), base.sourceDigest);
  assert.equal(await readFile(join(base.source, sourceFile), "utf8"), passingSource);
  const inspection = ["--build", result.buildId];
  assert.deepEqual(JSON.parse((await run("inspect", inspection)).stdout), result);
  assert.equal((await run("inspect", [...inspection, "--spec"])).stdout, spec.toString("utf8"));
  await assert.rejects(access(runnerMarker), { code: "ENOENT" });
});

test("revise reports an unusable base before model work and retains the accepted spec for inspection", async t => {
  for (const [name, expected] of [
    ["unpublished", /Unknown or unpublished revision/],
    ["prepared only", /no retained source/],
    ["missing source", /no such file or directory/],
    ["changed package", /differs from the verified package/],
    ["changed source", /retained source differs/],
  ]) {
    await t.test(name, async t => {
      const { options, spec, runnerMarker, run, revise } = await setup(t);
      const base = name === "unpublished"
        ? { revisionId: unknownRevision }
        : await storedBase(options.stateDir, name === "prepared only" ? undefined : 2);
      if (name === "missing source") await rm(base.source, { recursive: true });
      if (name === "changed package") await writeFile(base.start, "#!/bin/sh\nexit 1\n");
      if (name === "changed source") await writeFile(join(base.source, sourceFile), "// modified\n");
      let result;
      await assert.rejects(revise(base.revisionId), error => {
        assert.equal(error.code, 1);
        assert.equal(error.stderr, "");
        result = JSON.parse(error.stdout);
        assert.equal(result.status, "failed");
        assert.equal(result.stage, "setup");
        assert.equal(result.baseRevisionId, base.revisionId);
        assert.ok(result.message.includes(base.revisionId));
        assert.match(result.message, expected);
        assert.equal(result.model, undefined);
        assert.equal(result.attempts, undefined);
        assert.equal(result.revisionId, undefined);
        return true;
      });
      const inspection = ["--build", result.buildId];
      assert.deepEqual(JSON.parse((await run("inspect", inspection)).stdout), result);
      assert.equal((await run("inspect", [...inspection, "--spec"])).stdout, spec.toString("utf8"));
      await assert.rejects(access(runnerMarker), { code: "ENOENT" });
    });
  }
});
