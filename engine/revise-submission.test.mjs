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
import { createMastraBuilder } from "./mastra-builder.mjs";
import { digestPackage } from "./package.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const workout = new URL("../examples/workout-tracker/", import.meta.url);
const baseSpec = new URL("openspec/specs/workout-tracking/spec.md", workout);
const updateSpec = new URL("revisions/by-exercise/openspec/specs/workout-tracking/spec.md", workout);
const sourceFile = "pb_hooks/app.pb.js";
const passingSource = "// source from the passing attempt\n";
const migrationFile = "pb_migrations/001_create_sets.js";
const migrationSource = "// original migration\n";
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
    await mkdir(dirname(join(source, migrationFile)));
    await writeFile(join(source, migrationFile), migrationSource);
    sourceDigest = await digestPackage(source);
    evidence = { attempts: [
      { number: 1, status: "failed" },
      { number: packageAttempt, status: "passed", packageDigest, sourceDigest },
    ] };
    await mkdir(join(buildDir, "workspace", "source", "pb_hooks"), { recursive: true });
    await writeFile(join(buildDir, "workspace", "source", sourceFile), "// mutable workspace\n");
  }
  const { revisionId } = await publishRevision({ stateDir, buildId, candidate, attempt: packageAttempt, evidence });
  return { buildDir, revisionId, start, source, packageDigest, sourceDigest };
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
        return {
          design: "Use the existing schema and update the summary.",
          tasks: ["Edit the summary."],
          interfaceChanges: "Show a breakdown beside the total.",
          migration: "Use the records as stored.",
        };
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

test("the Mastra revision planner reads both specs and the seeded source, and records the compatibility plan", async t => {
  const { options, spec, run } = await setup(t);
  const base = await storedBase(options.stateDir, 2);
  const plan = {
    design: "Compute the breakdown from existing records.",
    tasks: ["Update the summary handler."],
    interfaceChanges: "Add workingSetsByExercise to weeklyTotals and keep workingSets.",
    migration: "No migration is needed because the existing records contain exercise names and set types.",
  };
  const baseBytes = await readFile(join(base.buildDir, "spec.md"));
  const planning = [
    ({ text, tools }) => {
      assert.match(text, /Break down weekly working sets by exercise/);
      assert.match(text, /Keep the base migration files intact/);
      assert.ok(text.includes(base.revisionId));
      assert.deepEqual(tools.map(tool => tool.name),
        ["list_inputs", "read_input", "list_source", "read_source", "submit_plan", "request_clarification"]);
      const submit = tools.find(tool => tool.name === "submit_plan");
      assert.deepEqual(submit.parameters.required, ["design", "tasks", "interfaceChanges", "migration"]);
      return { name: "list_source", args: {} };
    },
    ({ text }) => {
      assert.ok(text.includes(sourceFile));
      assert.ok(text.includes(migrationFile));
      return { name: "read_source", args: { path: sourceFile } };
    },
    ({ text }) => {
      assert.match(text, /source from the passing attempt/);
      return { name: "read_input", args: { path: "base-spec.md" } };
    },
    ({ text }) => {
      assert.match(text, /Report weekly working sets through the UI and MCP/);
      assert.doesNotMatch(text, /Break down weekly working sets by exercise/);
      return { name: "read_input", args: { path: "spec.md" } };
    },
    ({ text }) => {
      assert.match(text, /Break down weekly working sets by exercise/);
      return { name: "submit_plan", args: plan };
    },
  ];
  const edit = (oldText, newText, instruction) => ({ text, tools }) => {
    assert.ok(tools.some(tool => tool.name === "replace_source"));
    assert.ok(text.includes(plan.interfaceChanges));
    assert.ok(text.includes(plan.migration));
    assert.match(text, /Keep the base migration files intact/);
    assert.match(text, instruction);
    return { name: "replace_source", args: { path: sourceFile, oldText, newText } };
  };
  const submit = () => ({ name: "submit_candidate", args: {} });
  const responses = [
    ...planning,
    edit("passing attempt", "new revision", /seeded source workspace/),
    submit,
    edit("new revision", "repaired revision", /The exercise count is missing/),
    submit,
  ];
  let modelError;
  const builder = createMastraBuilder({
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "revision-fixture" },
    async fetch(_url, options) {
      try {
        const body = JSON.parse(options.body);
        const { name, args } = responses.shift()({
          text: body.messages.at(-1).content, tools: body.tools.map(tool => tool.function),
        });
        return Response.json({
          id: "completion",
          object: "chat.completion",
          model: "revision-fixture",
          choices: [{
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "tool-call", type: "function", function: { name, arguments: JSON.stringify(args) } }],
            },
          }],
        });
      } catch (error) {
        modelError = error;
        throw error;
      }
    },
  });
  const result = await revisePackage({
    ...options,
    baseRevisionId: base.revisionId,
    runnerPath: join(options.stateDir, "unavailable-runner"),
    builder: {
      ...builder,
      async implement(input) {
        await builder.implement(input);
        // Exercise the same scoped model repair without starting a runtime in this unit test.
        await builder.repair({ ...input, failure: { attempt: 1, message: "The exercise count is missing." } });
      },
    },
  });
  if (modelError) throw modelError;
  assert.equal(responses.length, 0);
  assert.equal(result.stage, "verification", result.message);
  assert.match(result.message ?? "", /Acceptance runner is unavailable/);
  assert.equal(result.interfaceChanges, plan.interfaceChanges);
  assert.equal(result.migration, plan.migration);
  assert.equal(result.baseRevisionId, base.revisionId);
  const buildDir = buildDirectory(options.stateDir, result.buildId);
  assert.equal(await readFile(join(buildDir, result.workspace, sourceFile), "utf8"), "// source from the repaired revision\n");
  assert.equal(await readFile(join(buildDir, result.workspace, migrationFile), "utf8"), migrationSource);
  assert.equal(await digestPackage(base.source), base.sourceDigest);

  await writeFile(join(base.buildDir, "spec.md"), "Changed parent document after the update.\n");
  await writeFile(options.specPath, "Changed submitted document after the update.\n");
  const inspection = JSON.parse((await run("inspect", ["--build", result.buildId])).stdout);
  assert.deepEqual(inspection, result);
  assert.deepEqual(await readFile(join(buildDir, inspection.inputs.baseSpec)), baseBytes);
  assert.deepEqual(await readFile(join(buildDir, inspection.inputs.spec)), spec);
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
