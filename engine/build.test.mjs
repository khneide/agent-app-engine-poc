import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildPackage, resolveRevision } from "./build.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const spec = fileURLToPath(new URL("../examples/workout-tracker/openspec/specs/workout-tracking/spec.md", import.meta.url));

async function createCandidate(t) {
  const root = await mkdtemp(join(tmpdir(), "engine-build-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const candidateDir = join(root, "candidate");
  const runnerPath = join(root, "runner.mjs");
  await mkdir(candidateDir);
  await writeFile(join(candidateDir, "asset"), "the tested package\n");
  const launcher = '#!/bin/sh\ncat "$(dirname "$0")/asset"\n';
  await writeFile(join(candidateDir, "start"), launcher, { mode: 0o755 });
  return { root, stateDir, candidateDir, runnerPath };
}

test("a passing build publishes the same package the independent runner exercised", async t => {
  const { root, stateDir, candidateDir, runnerPath } = await createCandidate(t);
  const specPath = join(root, "input.md");
  const submitted = Buffer.from((await readFile(spec, "utf8")).replace(/\r?\n/g, "\r\n"));
  await writeFile(specPath, submitted);
  await writeFile(runnerPath, `#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const [flag, packageDir] = process.argv.slice(2);
assert.equal(flag, "--package");
assert.notEqual(packageDir, ${JSON.stringify(candidateDir)});
const launched = execFileSync(join(packageDir, "start"), { encoding: "utf8" });
assert.equal(launched, "the tested package\\n");
console.log(JSON.stringify({ packageDir, launched }));
console.error("runner diagnostic output");
`, { mode: 0o755 });

  const buildRun = await exec(process.execPath, [cli, "build", "--state-dir", stateDir,
    "--spec", specPath, "--package", candidateDir, "--runner", runnerPath], { cwd: root });
  assert.equal(buildRun.stderr, "");
  const built = JSON.parse(buildRun.stdout);
  assert.equal(built.status, "passed");
  assert.match(built.packageDigest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(built.verification.exitCode, 0);
  assert.equal(built.verification.signal, null);
  assert.equal(built.verification.stderr, "runner diagnostic output\n");

  await writeFile(specPath, "The caller edited the original spec.\n");
  await rm(candidateDir, { recursive: true });
  const inspectArgs = [cli, "inspect", "--state-dir", stateDir, "--build", built.buildId];
  const [metadata, retainedSpec] = await Promise.all([
    exec(process.execPath, inspectArgs, { cwd: root }),
    exec(process.execPath, [...inspectArgs, "--spec"], { cwd: root, encoding: "buffer" }),
  ]);
  assert.deepEqual(JSON.parse(metadata.stdout), built);
  assert.deepEqual(retainedSpec.stdout, submitted);

  const { packageDir } = await resolveRevision(stateDir, built.revisionId);
  assert.deepEqual(JSON.parse(built.verification.stdout), { packageDir, launched: "the tested package\n" });
  assert.equal(await readFile(join(packageDir, "asset"), "utf8"), "the tested package\n");

  await chmod(join(packageDir, "start"), 0o644);
  await assert.rejects(resolveRevision(stateDir, built.revisionId), /differs from the verified package/);
});

test("a runner's successful exit does not publish a package its checks changed", async t => {
  const { stateDir, candidateDir, runnerPath } = await createCandidate(t);
  await writeFile(runnerPath, `#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

await writeFile(join(process.argv[3], "asset"), "new contents\\n");
`, { mode: 0o755 });

  const built = await buildPackage({ stateDir, specPath: spec, candidateDir, runnerPath });
  assert.equal(built.status, "failed");
  assert.equal(built.verification.exitCode, 0);
  assert.match(built.message, /package changed during acceptance verification/);
  assert.equal(built.revisionId, undefined);
  await assert.rejects(resolveRevision(stateDir, `rev-${built.buildId}`), /Unknown or unpublished revision/);
});
