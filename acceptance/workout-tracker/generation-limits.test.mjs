import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildDirectory } from "../../engine/build.mjs";
import { generationFixture } from "./generation-fixture.mjs";

const lifecycle = new URL("./lifecycle.mjs", import.meta.url);
const sourcePath = "pb_hooks/probe.pb.js";
const scenario = "The probe returns the expected value";

async function writeCandidate(workspace, value) {
  await workspace.writeSource(sourcePath, `
routerAdd("GET", "/healthz", (e) => e.json(200, { status: "ok" }));
routerAdd("GET", "/probe", (e) => e.json(200, { value: ${value} }));
`);
}

function scriptedBuilder(calls) {
  return {
    identity: { provider: "scripted", model: "limit-fixture" },
    async plan() {
      calls.push("plan");
      return { design: "Expose a probe for the independent check.", tasks: ["Write probe routes."] };
    },
    async implement({ workspace }) {
      calls.push("implement");
      await writeCandidate(workspace, 1);
    },
    async repair({ workspace }) {
      calls.push("repair");
      await writeCandidate(workspace, 2);
    },
  };
}

async function reopenFailedBuild(fixture, result) {
  assert.equal(result.status, "failed", JSON.stringify(result));
  assert.equal(Object.hasOwn(result, "revisionId"), false);
  const { stdout } = await fixture.command("inspect", "--build", result.buildId);
  const inspected = JSON.parse(stdout);
  assert.deepEqual(inspected, result);

  await assert.rejects(fixture.command("deploy", "--revision", `rev-${inspected.buildId}`,
    "--app", "unpublished", "--port", "8090"), error => {
    assert.equal(error.code, 1);
    assert.match(JSON.parse(error.stderr).message, /Unknown or unpublished revision/);
    return true;
  });
  await assert.rejects(access(join(fixture.stateDir, "apps", "unpublished")), { code: "ENOENT" });
  return { inspected, buildDir: buildDirectory(fixture.stateDir, inspected.buildId) };
}

async function writeProbeRunner(fixture) {
  const runnerPath = join(fixture.root, "check.mjs");
  const runnerCalls = join(fixture.root, "runner-calls.txt");
  await writeFile(runnerPath, `#!/usr/bin/env node
import { appendFile } from "node:fs/promises";
import { withScenario } from ${JSON.stringify(lifecycle.href)};

await appendFile(${JSON.stringify(runnerCalls)}, "started\\n");
try {
  await withScenario(process.argv[3], ${JSON.stringify(scenario)}, async ({ baseURL }) => {
    const response = await fetch(baseURL + "/probe");
    const { value } = await response.json();
    if (value !== 3) throw new Error("expected 3, observed " + value);
  });
} catch (error) {
  console.error("FAIL " + error.message);
  process.exitCode = 1;
}
`, { mode: 0o700 });
  return { runnerPath, runnerCalls };
}

for (const [maxRepairs, name] of [
  [0, "zero repairs stop after the initial candidate fails"],
  [1, "one repair stops after the repaired candidate fails"],
]) {
  test(name, {
    skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
  }, async t => {
    const fixture = await generationFixture(t);
    const { runnerPath, runnerCalls } = await writeProbeRunner(fixture);
    const calls = [];
    const result = await fixture.generate({ builder: scriptedBuilder(calls), maxRepairs, runnerPath });
    const { inspected, buildDir } = await reopenFailedBuild(fixture, result);
    const attemptCount = maxRepairs + 1;
    assert.deepEqual(calls, ["plan", "implement", ...Array(maxRepairs).fill("repair")]);
    assert.equal(await readFile(runnerCalls, "utf8"), "started\n".repeat(attemptCount));
    assert.equal(inspected.maxRepairs, maxRepairs);
    assert.equal(inspected.attempts.length, attemptCount);

    for (const [index, attempt] of inspected.attempts.entries()) {
      const number = index + 1;
      assert.equal(attempt.number, number);
      assert.equal(attempt.status, "failed");
      assert.equal(attempt.infrastructure, false);
      assert.equal(attempt.verification.exitCode, 1);
      assert.equal(attempt.verification.stderr.trim(), `FAIL ${scenario} — expected 3, observed ${number}`);
      assert.deepEqual(JSON.parse(await readFile(join(buildDir, attempt.result), "utf8")), attempt);
      assert.ok((await readFile(join(buildDir, attempt.source, sourcePath), "utf8")).includes(`{ value: ${number} }`));
    }
    assert.deepEqual(inspected.verification, inspected.attempts.at(-1).verification);
  });
}

test("the next repair receives evidence of an unchanged source and repeated diagnostic", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const fixture = await generationFixture(t);
  const { runnerPath, runnerCalls } = await writeProbeRunner(fixture);
  const repairs = [];
  const builder = {
    ...scriptedBuilder([]),
    async repair({ workspace, failure }) {
      repairs.push(failure);
      if (failure.attempt === 2) await writeCandidate(workspace, 3);
    },
  };
  const result = await fixture.generate({ builder, maxRepairs: 2, runnerPath });
  assert.equal(result.status, "passed", JSON.stringify(result));
  assert.equal(result.packageAttempt, 3);
  assert.match(result.revisionId, /^rev-/);
  assert.equal(await readFile(runnerCalls, "utf8"), "started\n".repeat(3));
  assert.deepEqual(result.attempts.map(({ status }) => status), ["failed", "failed", "passed"]);
  assert.equal(result.attempts[1].sourceDigest, result.attempts[0].sourceDigest);
  assert.notEqual(result.attempts[2].sourceDigest, result.attempts[1].sourceDigest);
  assert.deepEqual(repairs, [
    { attempt: 1, message: undefined, verification: result.attempts[0].verification },
    {
      attempt: 2,
      message: undefined,
      verification: result.attempts[1].verification,
      previousAttempt: { number: 1, sameSource: true, sameDiagnostic: true },
    },
  ]);
});

test("an unavailable acceptance runner records an infrastructure diagnostic without repair", async t => {
  const fixture = await generationFixture(t);
  const runnerPath = join(fixture.root, "missing-check");
  const calls = [];
  const result = await fixture.generate({ builder: scriptedBuilder(calls), maxRepairs: 1, runnerPath });
  const { inspected, buildDir } = await reopenFailedBuild(fixture, result);

  assert.deepEqual(calls, ["plan", "implement"]);
  assert.match(inspected.message, /Acceptance runner is unavailable/);
  assert.ok(inspected.message.includes(runnerPath));
  assert.equal(inspected.attempts.length, 1);
  const [attempt] = inspected.attempts;
  assert.equal(attempt.number, 1);
  assert.equal(attempt.status, "failed");
  assert.equal(attempt.infrastructure, true);
  assert.equal(attempt.message, inspected.message);
  assert.equal(attempt.verification, undefined);
  assert.deepEqual(JSON.parse(await readFile(join(buildDir, attempt.result), "utf8")), attempt);
  assert.ok((await readFile(join(buildDir, attempt.source, sourcePath), "utf8")).includes("{ value: 1 }"));
});
