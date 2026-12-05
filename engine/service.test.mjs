import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { addWorkoutBreakdown, writeWorkoutSource } from "../acceptance/workout-tracker/generation-fixture.mjs";
import { buildDirectory, recordSubmission, writeBuildRecord } from "./build.mjs";
import { createMastraVerificationPlanner } from "./mastra-verifier.mjs";
import { startAppService } from "./service.mjs";
import { readFrozenChecks } from "./verification-plan.mjs";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const serviceModule = new URL("./service.mjs", import.meta.url).href;
const weekStarting = "2026-11-30";
const spec = `# Weekly Workout Summary Specification

## Purpose

Read the number of working sets saved for a week. Use the browser to log sets.

## Requirements

### Requirement: Count working sets
The app SHALL expose the MCP read operation weeklyTotals with weekStarting as an ISO Monday date and a workingSets result.

#### Scenario: A new week has no entries
- **WHEN** the user opens an empty app in the browser and calls weeklyTotals for ${weekStarting}
- **THEN** the browser shows "No sets logged this week."
- **AND** the operation returns workingSets equal to 0
`;
const addedRequirements = `### Requirement: Report working sets per exercise
The app SHALL also expose workingSetsByExercise in weeklyTotals, including existing working sets.

#### Scenario: Read the new breakdown on earlier records
- **GIVEN** the user logged five bench press repetitions as a working set on 2026-12-01 using the base app's browser form
- **WHEN** the user calls weeklyTotals for ${weekStarting} on the updated app
- **THEN** workingSetsByExercise is {"bench press":1}
`;
const revisedSpec = `${spec.replace("A new week has no entries", "An empty week has no entries")
  .replace("the operation returns workingSets equal to 0", "the operation reports 0 working sets")}\n${addedRequirements}`;
const readTotal = { action: "call", operation: "weeklyTotals", effect: "read", arguments: { weekStarting } };
const freshCheck = { scenario: "S1", steps: [
  { action: "open", path: "/" },
  { action: "assert-visible", text: "No sets logged this week." },
  readTotal, { action: "assert-result", path: ["workingSets"], comparison: "equals", expected: 0 },
] };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "app-engine-service-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, stateDir: join(root, "state") };
}

async function connect(t, url) {
  const client = new Client({ name: "engine-service-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  return client;
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(result.structuredContent, JSON.stringify(result));
  return result.structuredContent;
}

async function untilBuild(client, buildId, match, options = {}) {
  const deadline = Date.now() + 15_000;
  do {
    const result = await call(client, "get_build", { buildId, ...options });
    if (match(result)) return result;
    if (!["accepted", "generating"].includes(result.status)) assert.fail(JSON.stringify(result));
    await delay(30);
  } while (Date.now() < deadline);
  assert.fail(`Build ${buildId} did not reach the expected state.`);
}

const complete = result => !["accepted", "generating"].includes(result.status);

async function startProcess(t, root, args) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill("SIGKILL");
    await exited;
  });
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const result = await Promise.race([
    once(lines, "line").then(([line]) => JSON.parse(line)),
    exited.then(() => assert.fail(`Service exited before startup. ${errors}`)),
    delay(10_000, undefined, { ref: false }).then(() => assert.fail(`Service did not start. ${errors}`)),
  ]);
  assert.equal(result.status, "ready");
  return { child, exited, url: result.url };
}

test("MCP submissions survive disconnects and correct an incomplete revision plan under the accepted build ID", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const { stateDir } = await fixture(t);
  const { promise: gate, resolve: proceed } = Promise.withResolvers();
  const { promise: correctionGate, resolve: correct } = Promise.withResolvers();
  const { promise: correctionRequested, resolve: observeCorrection } = Promise.withResolvers();
  const originalPurpose = "Read the number of working sets saved for a week. Use the browser to log sets.";
  const purpose = "Read the number of working sets saved for a week and the totals by exercise.";
  const submitted = spec.replace("the operation returns workingSets equal to 0", 'the operation returns `{"workingSets":0}`')
    .trimEnd().replaceAll("\n", "\r\n");
  const additiveSpec = `${submitted.replace(originalPurpose, purpose)}\r\n\r\n${addedRequirements.trimEnd()}\r\n`;
  const incomplete = { status: "planned", checks: [], transitions: [{
    scenario: "S2",
    baseSteps: [
      { action: "open", path: `/?weekStarting=${weekStarting}` },
      { action: "fill", label: "Date", value: "2026-12-01" },
      { action: "fill", label: "Exercise", value: "bench press" },
      { action: "fill", label: "Repetitions", value: "5" },
      { action: "select", label: "Set type", option: "Working" },
      { action: "click", role: "button", name: "Log set" },
      { action: "assert-text", role: "status", name: "Working sets", comparison: "equals", expected: "1" },
    ],
    candidateSteps: [readTotal, {
      action: "assert-result", path: ["workingSetsByExercise"], comparison: "equals", expected: { "bench press": 1 },
    }],
  }] };
  let plans = 0;
  const options = {
    stateDir, port: 0, maxRepairs: 0,
    verificationPlanner: { async plan(input) {
      const { spec, scenarios, coverage, base, correction } = input;
      plans += 1;
      if (!base) {
        assert.equal(spec, submitted);
        await gate;
        return { status: "planned", checks: [freshCheck] };
      }
      assert.equal(spec, undefined);
      if (!correction) {
        assert.deepEqual(base.operations, [{ operation: "weeklyTotals", effect: "read", arguments: ["weekStarting"] }]);
      }
      if (coverage.S1 === "retained") {
        assert.deepEqual(scenarios.map(scenario => scenario.id), ["S2"]);
        assert.deepEqual(base.coverage, { B1: { status: "retained", currentScenario: "S1" } });
        assert.deepEqual(base.scenarios, []);
        assert.equal(base.relatedChecks, undefined);
        assert.equal(correction, undefined);
        return incomplete;
      }
      assert.deepEqual(base.scenarios.map(scenario => scenario.id), ["B1"]);
      if (!correction) {
        assert.deepEqual(scenarios.map(scenario => scenario.id), ["S1", "S2"]);
        return incomplete;
      }
      assert.deepEqual(scenarios.map(scenario => scenario.id), ["S1"]);
      assert.deepEqual(base.relatedChecks, { B1: [freshCheck.steps] });
      assert.equal(base.operations, undefined);
      assert.ok(!JSON.stringify(input).includes("bench press"));
      observeCorrection(input);
      await correctionGate;
      return { status: "corrected", checks: [{ scenario: "S1", entries: [{ steps: freshCheck.steps }] }] };
    } },
    builder: {
      identity: { provider: "scripted", model: "workout" },
      plan({ workspace }) {
        return {
          design: "Read the totals through MCP.", tasks: ["Write the workout app."],
          ...(workspace.inputs.baseRevisionId && { interfaceChanges: "Add workingSetsByExercise.", migration: "Use the existing collections." }),
        };
      },
      implement({ workspace }) {
        return workspace.inputs.baseRevisionId ? addWorkoutBreakdown(workspace) : writeWorkoutSource(workspace);
      },
    },
  };
  const service = await startAppService(options);
  t.after(async () => { proceed(); correct(); await service.close(); });
  const first = await connect(t, service.url);
  const second = await connect(t, service.url);
  const request = { spec: submitted, requestId: "lost-submission" };
  const [accepted, duplicate] = await Promise.all([call(first, "submit_build", request), call(second, "submit_build", request)]);
  assert.equal(accepted.buildId, duplicate.buildId);
  assert.ok([accepted.status, duplicate.status].includes("accepted"));
  await first.close();
  // Recover the build ID using only the original submission inputs.
  const replay = await call(second, "submit_build", request);
  assert.equal(replay.buildId, accepted.buildId);
  const pending = await untilBuild(second, replay.buildId, result => result.stage === "verification-planning",
    { view: "summary", includeSpec: true });
  assert.deepEqual(pending, {
    buildId: accepted.buildId, status: "generating", stage: "verification-planning", spec: submitted,
  });
  assert.equal((await call(second, "submit_build", { ...request, spec: revisedSpec })).status, "conflict");
  assert.equal(plans, 1);
  proceed();
  const published = await untilBuild(second, accepted.buildId, complete, { includeSpec: true });
  assert.equal(published.status, "passed", published.message);
  assert.equal(published.spec, submitted);
  assert.equal(published.checks.digest, published.verification.checkDigest);
  assert.equal(published.verification.scenarios[0].status, "passed");
  assert.deepEqual(await call(second, "get_build", { buildId: accepted.buildId, view: "summary" }), {
    buildId: accepted.buildId, status: "passed", stage: "verification", revisionId: published.revisionId, attemptCount: 1,
    verification: { exitCode: 0, signal: null, checkDigest: published.checks.digest, scenarioCount: 1, failedScenarioCount: 0 },
  });
  await second.close();
  await service.close();

  const restarted = await startAppService(options);
  t.after(() => restarted.close());
  const client = await connect(t, restarted.url);
  assert.deepEqual(await call(client, "get_build", { buildId: accepted.buildId, includeSpec: true }), published);
  assert.deepEqual(await call(client, "submit_build", request), { buildId: accepted.buildId, status: "passed" });
  assert.equal((await call(client, "submit_build", { ...request, baseRevisionId: published.revisionId })).status, "conflict");
  assert.equal(plans, 1);

  const updateRequest = { spec: revisedSpec, baseRevisionId: published.revisionId, requestId: "revise-workout" };
  const update = await call(client, "submit_build", updateRequest);
  assert.equal(update.status, "accepted");
  assert.equal(update.baseRevisionId, published.revisionId);
  const correctionRequest = await Promise.race([
    correctionRequested,
    delay(5_000, undefined, { ref: false }).then(() => assert.fail("Verification planning did not request a correction.")),
  ]);
  const correction = correctionRequest.correction;
  assert.deepEqual(correction, {
    mode: "scoped", targets: { checks: [{ scenario: "S1", entries: [] }] },
    diagnostics: [{
      code: "missing-scenario-coverage", scenarioId: "S1", scenario: "An empty week has no entries",
      message: "Acceptance plan does not cover scenario An empty week has no entries. Add a check or transition for S1.",
      relatedBaseScenarios: [{ scenarioId: "B1", name: "A new week has no entries", retainedCheckCount: 1 }],
    }],
  });
  const buildDir = buildDirectory(stateDir, update.buildId);
  const correcting = await call(client, "get_build", { buildId: update.buildId, includeSpec: true });
  assert.equal(correcting.stage, "verification-planning");
  assert.equal(correcting.status, "generating");
  assert.equal(correcting.spec, revisedSpec);
  assert.equal(correcting.checks, undefined);
  assert.equal(correcting.diagnostics, undefined);
  assert.equal(correcting.correction, undefined);
  assert.deepEqual(await call(client, "submit_build", updateRequest), { buildId: update.buildId, status: "generating" });
  const evidence = join(buildDir, "verification-planning");
  assert.deepEqual(JSON.parse(await readFile(join(evidence, "rejected-1.json"))), {
    previousDraft: incomplete, diagnostics: correction.diagnostics,
  });
  assert.deepEqual(JSON.parse(await readFile(join(evidence, "correction-request-2.json"))), correctionRequest);
  await assert.rejects(access(join(buildDir, "workspace")), { code: "ENOENT" });
  await assert.rejects(access(join(buildDir, "checks.json")), { code: "ENOENT" });
  correct();
  const revised = await untilBuild(client, update.buildId, complete, { includeSpec: true });
  assert.equal(revised.status, "passed", revised.message ?? revised.verification?.stderr);
  assert.equal(revised.revisionId, `rev-${update.buildId}`);
  assert.equal(revised.baseRevisionId, published.revisionId);
  assert.equal(revised.spec, revisedSpec);
  assert.equal(revised.interfaceChanges, "Add workingSetsByExercise.");
  assert.equal(revised.migration, "Use the existing collections.");
  assert.equal(revised.correction, undefined);
  assert.equal(revised.checks.digest, revised.verification.checkDigest);
  assert.equal(revised.checks.baseCheckDigest, published.checks.digest);
  const frozen = await readFrozenChecks(buildDir, revised.checks);
  assert.deepEqual(frozen.cases.map(({ scenario }) => scenario.id), ["S1", "B1", "S2"]);
  assert.deepEqual(frozen.cases[1].steps, freshCheck.steps);
  assert.deepEqual(frozen.cases[2].baseSteps, incomplete.transitions[0].baseSteps);
  assert.deepEqual(frozen.cases[2].candidateSteps, incomplete.transitions[0].candidateSteps);
  assert.equal(revised.verification.scenarios.find(scenario => scenario.phase === "transition").status, "passed");
  const revisionSummary = await call(client, "get_build", { buildId: update.buildId, view: "summary", includeSpec: true });
  assert.equal(revisionSummary.revisionId, revised.revisionId);
  assert.equal(revisionSummary.baseRevisionId, published.revisionId);
  assert.equal(revisionSummary.spec, revisedSpec);
  assert.equal(revisionSummary.interfaceChanges, revised.interfaceChanges);
  assert.equal(revisionSummary.migration, revised.migration);
  assert.equal(revisionSummary.verification.scenarioCount, 3);
  assert.equal(plans, 3);

  await t.test("additive MCP submissions preserve accepted blocks and inherit their checks", async () => {
    const request = {
      baseRevisionId: published.revisionId,
      requestId: "append-workout-breakdown",
      appendToBase: { requirements: addedRequirements, purpose },
    };
    const buildsDir = join(stateDir, "builds");
    const existing = (await readdir(buildsDir)).sort();
    const { tools } = await client.listTools();
    const { inputSchema } = tools.find(tool => tool.name === "submit_build");
    assert.deepEqual(inputSchema.properties.appendToBase.required, ["requirements"]);

    const invalidInputs = [
      [{ requestId: request.requestId }, /exactly one/],
      [{ ...request, spec: additiveSpec }, /exactly one/],
      [{ ...request, baseRevisionId: undefined }, /live baseRevisionId/],
      [{ ...request, baseRevisionId: "rev-00000000-0000-4000-8000-000000000001" }, /Unknown or unpublished revision/],
      [{ ...request, appendToBase: { requirements: "#### Scenario: Skips its requirement" } }, /must start with a ### Requirement/],
      [{ ...request, appendToBase: { requirements: addedRequirements + "\n## Purpose\nReplace it." } }, /only new requirement/],
      [{ ...request, appendToBase: { requirements: addedRequirements + "\n```json\n{}" } }, /closed code fences/],
      [{ ...request, appendToBase: { requirements: addedRequirements, purpose: "New purpose\n## Requirements" } }, /Purpose prose/],
      [{ ...request, appendToBase: { requirements: addedRequirements.replace("Report working sets per exercise", "count  WORKING sets") } }, /repeats the requirement/],
      [{ ...request, appendToBase: { requirements: addedRequirements.split("#### Scenario:")[0] } }, /at least one scenario/],
    ];
    for (const [input, message] of invalidInputs) {
      const rejected = await call(client, "submit_build", input);
      assert.equal(rejected.status, "invalid", JSON.stringify(rejected));
      assert.equal(rejected.buildId, undefined);
      assert.ok(rejected.diagnostics.some(issue => message.test(issue.message)), JSON.stringify(rejected.diagnostics));
    }
    assert.deepEqual((await readdir(buildsDir)).sort(), existing);
    assert.equal(plans, 3);

    const [first, retry] = await Promise.all([call(client, "submit_build", request), call(client, "submit_build", request)]);
    assert.equal(first.buildId, retry.buildId);
    const additive = await untilBuild(client, first.buildId, complete, { includeSpec: true });
    assert.equal(additive.status, "passed", additive.message ?? additive.verification?.stderr);
    assert.equal(additive.baseRevisionId, published.revisionId);
    assert.equal(additive.spec, additiveSpec);
    assert.deepEqual(await readFile(join(buildsDir, first.buildId, "spec.md")), Buffer.from(additiveSpec));
    assert.equal((await call(client, "get_build", { buildId: first.buildId, view: "summary", includeSpec: true })).spec, additiveSpec);
    assert.equal((await call(client, "get_build", { buildId: accepted.buildId, includeSpec: true })).spec, submitted);
    const frozen = await readFrozenChecks(buildDirectory(stateDir, first.buildId), additive.checks);
    assert.deepEqual(frozen.cases.map(({ scenario }) => scenario.id), ["S1", "S2"]);
    assert.equal(frozen.cases[0].inherited, true);
    assert.deepEqual(frozen.cases[0].steps, freshCheck.steps);
    assert.deepEqual(frozen.changes, []);

    const replay = await call(client, "submit_build", { ...request, appendToBase: { purpose, requirements: addedRequirements } });
    assert.deepEqual(replay, { buildId: first.buildId, status: "passed" });
    for (const changed of [
      { ...request, appendToBase: { ...request.appendToBase, requirements: addedRequirements.trimEnd() } },
      { ...request, appendToBase: { requirements: addedRequirements } },
      { ...request, baseRevisionId: revised.revisionId },
      { baseRevisionId: published.revisionId, requestId: request.requestId, spec: additiveSpec },
    ]) {
      assert.equal((await call(client, "submit_build", changed)).status, "conflict");
    }
    const baseSpecPath = join(buildsDir, accepted.buildId, "spec.md");
    await writeFile(baseSpecPath, submitted.replace(originalPurpose, "A changed base spec."));
    try {
      const rejected = await call(client, "submit_build", { ...request, requestId: "different-additive-build" });
      assert.equal(rejected.status, "invalid");
      assert.equal(rejected.buildId, undefined);
      assert.match(rejected.diagnostics[0].message, /retained base spec differs/);
      assert.deepEqual(await call(client, "submit_build", request), replay);
      assert.deepEqual((await readdir(buildsDir)).sort(), [...existing, first.buildId].sort());
    } finally {
      await writeFile(baseSpecPath, submitted);
    }
    assert.equal(plans, 4);
  });
});

test("MCP polling bounds failed observations while full inspection returns the stored evidence", async t => {
  const { stateDir } = await fixture(t);
  const acceptedSpec = spec.replaceAll("\n", "\r\n");
  const { buildId } = await recordSubmission({ stateDir, specBytes: Buffer.from(acceptedSpec) });
  const buildDir = buildDirectory(stateDir, buildId);
  const service = await startAppService({ stateDir, port: 0 });
  t.after(() => service.close());
  const client = await connect(t, service.url);
  const polling = { buildId, view: "summary" };
  assert.deepEqual(await call(client, "get_build", polling), { buildId, status: "accepted" });

  const source = {
    operation: "listSwatches", callStep: 3,
    container: { path: ["items"], arrayLength: 1, preview: "[{ inkName: 'Diamant Grey', colorFamily: 'grey' }]" },
  };
  const step = {
    action: "assert-result", target: ["items", 1], comparison: "contains",
    expected: { inkName: "Diamant Grey", colorFamily: "grey" }, observed: { missing: true }, source,
  };
  const failure = {
    check: 2, scenarioId: "S2", scenario: "Two adds of the same ink name create two records",
    phase: "transition", failedPhase: "candidate", status: "failed",
    message: "The second item was missing.",
    steps: [{ status: "passed", action: "call", target: "listSwatches" }, { ...step, status: "failed" }],
  };
  const large = "large observation ".repeat(4000);
  const largeFailure = {
    ...failure, check: 3, scenarioId: "S3",
    steps: [{
      ...step, status: "failed", expected: large, observed: [large],
      source: { ...source, container: { ...source.container, preview: large } },
    }],
  };
  const setupFailure = {
    ...failure, check: 4, scenarioId: "S4", failedPhase: "base",
    message: "The base package could not start.", steps: [],
  };
  const verification = {
    exitCode: 1, signal: null, stdout: large, stderr: large,
    scenarios: [{ status: "passed" }, failure, largeFailure, setupFailure, { ...failure, check: 5, scenarioId: "S5" }],
  };
  const attempts = Array.from({ length: 4 }, (_, index) => ({ number: index + 1, status: "failed", verification }));
  const common = { buildId, attempts };
  await writeBuildRecord(buildDir, { ...common, status: "generating", stage: "repair" });
  assert.deepEqual(await call(client, "get_build", polling), { buildId, status: "generating", stage: "repair", attemptCount: 4 });
  const record = { ...common, status: "failed", stage: "verification", verification };
  await writeBuildRecord(buildDir, record);

  const response = await client.callTool({ name: "get_build", arguments: polling });
  const { structuredContent: summary } = response;
  assert.deepEqual(JSON.parse(response.content[0].text), summary);
  assert.ok(response.content[0].text.length < 3500);
  assert.equal(summary.buildId, buildId);
  assert.equal(summary.stage, "verification");
  assert.equal(summary.status, "failed");
  assert.equal(summary.revisionId, undefined);
  assert.equal(summary.attemptCount, 4);
  assert.equal(summary.attempts, undefined);
  assert.equal(summary.verification.scenarioCount, 5);
  assert.equal(summary.verification.failedScenarioCount, 4);
  assert.equal(summary.verification.stdout, undefined);
  assert.equal(summary.verification.stderr, undefined);
  const [first, second, third] = summary.verification.failures;
  assert.equal(summary.verification.failures.length, 3);
  assert.deepEqual(first, {
    check: 2, scenarioId: "S2", scenario: failure.scenario, phase: "candidate", step,
  });
  for (const excerpt of [second.step.expected, second.step.observed.preview, second.step.source.container.preview]) {
    assert.ok(excerpt.length <= 320);
    assert.match(excerpt, /…$/);
  }
  assert.equal(third.phase, "base");
  assert.equal(third.message, setupFailure.message);
  assert.deepEqual(await call(client, "get_build", { buildId, view: "full", includeSpec: true }), { ...record, spec: acceptedSpec });
  assert.deepEqual(await call(client, "get_build", { buildId }), record);
  assert.equal(JSON.parse(await readFile(join(buildDir, "build.json"))).verification.stderr, large);

  // Older builds can have runner logs instead of per-scenario observations.
  const legacy = { buildId, status: "failed", verification: { exitCode: 1, signal: null, stdout: large, stderr: "FAIL: expected 2 sets" } };
  await writeBuildRecord(buildDir, legacy);
  assert.deepEqual(await call(client, "get_build", polling), {
    buildId, status: "failed", verification: { exitCode: 1, signal: null, message: "FAIL: expected 2 sets" },
  });

  const diagnostics = Array.from({ length: 5 }, (_, index) => ({
    code: "missing-scenario-coverage", scenarioId: `S${index + 1}`, message: large,
  }));
  await writeBuildRecord(buildDir, { buildId, status: "failed", stage: "verification-planning", diagnostics });
  const planningFailure = await call(client, "get_build", polling);
  assert.equal(planningFailure.diagnosticCount, diagnostics.length);
  assert.deepEqual(planningFailure.diagnostics.map(issue => issue.scenarioId), ["S1", "S2", "S3"]);
  assert.equal(planningFailure.diagnostics[0].code, "missing-scenario-coverage");
  assert.ok(planningFailure.diagnostics.every(issue => issue.message.length <= 320));
});

test("MCP inspection reports an unusable planner correction even when the provider completed both calls", async t => {
  const { stateDir } = await fixture(t);
  const secret = "mock-planner-output-credential-canary";
  const requests = [];
  const verificationPlanner = createMastraVerificationPlanner({
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "planner-fixture" },
    fetch(_url, { body }) {
      const input = JSON.parse(JSON.parse(body).messages.at(-1).content);
      requests.push(input);
      const content = input.correction ? JSON.stringify({
        status: "planned", checks: [{ scenario: "S1", steps: [{ action: secret }] }],
        [secret]: secret,
      }) : null;
      return Response.json({
        id: "planner-completion", model: "planner-fixture", created: 1,
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      });
    },
  });
  const service = await startAppService({
    stateDir, port: 0, verificationPlanner,
    builder: { get identity() { assert.fail("The builder should not start"); } },
  });
  t.after(() => service.close());
  const client = await connect(t, service.url);
  const { buildId } = await call(client, "submit_build", { spec, requestId: "bad-planner-correction" });
  const summary = await untilBuild(client, buildId, complete, { view: "summary" });
  const full = await call(client, "get_build", { buildId, includeSpec: true });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].correction.mode, "replacement");
  assert.equal(requests[1].correction.previousDraft, null);
  assert.equal(requests[1].correction.diagnostics[0].code, "verification-response-missing");
  assert.equal(summary.status, "failed");
  assert.equal(summary.stage, "verification-planning");
  assert.equal(summary.revisionId, undefined);
  assert.deepEqual(summary.diagnostics, full.diagnostics);
  assert.equal(summary.diagnosticCount, 1);
  assert.equal(summary.diagnostics[0].code, "verification-response-invalid-schema");
  assert.equal(summary.diagnostics[0].stage, "verification-correction");
  assert.match(summary.diagnostics[0].message, /checks\.0\.steps\.0\.action: Use a value allowed by the schema/);
  assert.equal(full.spec, spec);
  assert.deepEqual(full.modelCalls.map(({ stage, attempt, httpStatus, outcome }) =>
    [stage, attempt, httpStatus, outcome]), [
    ["verification-planning", 1, 200, "success"], ["verification-correction", 2, 200, "success"],
  ]);
  assert.ok(!JSON.stringify(full).includes(secret));
  const buildDir = buildDirectory(stateDir, buildId);
  for (const path of ["checks.json", "workspace"]) {
    await assert.rejects(access(join(buildDir, path)), { code: "ENOENT" });
  }
  const planningDir = join(buildDir, "verification-planning");
  for (const file of await readdir(planningDir)) {
    assert.ok(!(await readFile(join(planningDir, file), "utf8")).includes(secret));
  }
  const correction = JSON.parse(await readFile(join(planningDir, "correction-2.json"), "utf8"));
  assert.deepEqual(correction, { mode: "replacement", diagnostics: full.diagnostics });
});

test("invalid and ambiguous specs receive actionable outcomes before builder work", async t => {
  const { stateDir } = await fixture(t);
  let plans = 0;
  let started = 0;
  const question = "Which counts should the running total include?";
  const corrected = spec.replace("The app SHALL expose", "Count working sets only. The app SHALL expose");
  const unsupported = spec.replace("the browser shows", "a screen reader announces");
  const unsupportedReason = "The browser interpreter cannot capture screen reader output.";
  const service = await startAppService({
    stateDir, port: 0,
    verificationPlanner: { plan({ spec }) {
      plans += 1;
      if (spec === unsupported) return { status: "unsupported", scenario: "S1", reason: unsupportedReason };
      return spec === corrected
        ? { status: "planned", checks: [freshCheck] }
        : { status: "needs-clarification", scenario: "S1", question };
    } },
    builder: {
      identity: { provider: "scripted", model: "never-implements" },
      plan() { started += 1; return { question: "What should the app be called?" }; },
    },
  });
  t.after(() => service.close());
  const client = await connect(t, service.url);
  const invalid = await call(client, "submit_build", { spec: "# Invalid\n", requestId: "initial" });
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.buildId, undefined);
  assert.ok(invalid.diagnostics.length);
  assert.equal(plans, 0);
  await assert.rejects(readdir(join(stateDir, "builds")), { code: "ENOENT" });

  const original = await call(client, "submit_build", { spec, requestId: "initial" });
  const options = { view: "summary", includeSpec: true };
  const ambiguous = await untilBuild(client, original.buildId, complete, options);
  assert.deepEqual(ambiguous, {
    buildId: original.buildId, status: "needs-clarification", stage: "verification-planning",
    question, scenario: "A new week has no entries", spec,
  });
  assert.equal(started, 0);
  assert.equal((await call(client, "submit_build", { spec: corrected, requestId: "initial" })).status, "conflict");
  const resubmission = await call(client, "submit_build", { spec: corrected });
  assert.notEqual(resubmission.buildId, original.buildId);
  const result = await untilBuild(client, resubmission.buildId, complete, options);
  assert.equal(result.stage, "planning");
  assert.equal(result.spec, corrected);
  assert.equal(started, 1);
  assert.deepEqual(await call(client, "get_build", { buildId: original.buildId, ...options }), ambiguous);

  const { buildId } = await call(client, "submit_build", { spec: unsupported });
  const failed = await untilBuild(client, buildId, complete, { view: "summary" });
  assert.equal(failed.status, "failed");
  assert.equal(failed.stage, "verification-planning");
  assert.equal(failed.diagnosticCount, 1);
  assert.deepEqual(failed.diagnostics, [{
    code: "unsupported-scenario", scenario: "A new week has no entries", message: unsupportedReason,
  }]);
  assert.equal(started, 1);
});

test("the MCP service asks about contradictory group ordering before planning a package", async t => {
  const { stateDir } = await fixture(t);
  const spec = await readFile(new URL("../acceptance/ink-swatch-log/sort-contract.md", import.meta.url), "utf8");
  const corrected = spec.replace("`Pilot Fuyu-gaki` appears above `Iroshizuku Tsuki-yo`",
    "`Iroshizuku Tsuki-yo` appears above `Pilot Fuyu-gaki`");
  const examples = [
    ["Aurora Black", "Diamant Grey", "Iroshizuku Tsuki-yo"],
    ["Aurora Black", "Iroshizuku Tsuki-yo", "Diamant Brown", "Diamant Grey"],
    ["Iroshizuku Tsuki-yo", "Pilot Fuyu-gaki"],
  ];
  let plans = 0;
  let builders = 0;
  const service = await startAppService({
    stateDir, port: 0,
    verificationPlanner: { plan(input) {
      plans += 1;
      assert.equal(input.spec, corrected);
      const checks = examples.map((names, index) => ({
        scenario: `S${index + 1}`,
        steps: [{ action: "open", path: "/" }, { action: "assert-table", comparison: "equals",
          rows: names.map(name => [name]) }],
      }));
      checks.push({ scenario: "S4", steps: [
        { action: "call", operation: "listSwatches", effect: "read", arguments: {} },
        { action: "assert-result", path: ["items"], comparison: "equals", expected: [] },
      ] });
      return { status: "planned", checks };
    } },
    builder: {
      identity: { provider: "scripted", model: "plan-only" },
      async plan({ workspace }) {
        builders += 1;
        assert.equal(workspace.inputs.spec, corrected);
        const dir = join(workspace.sourceDir, "..", "..");
        const { checks } = JSON.parse(await readFile(join(dir, "build.json"), "utf8"));
        assert.deepEqual((await readFrozenChecks(dir, checks)).cases.map(item => item.scenario.id), ["S1", "S2", "S3", "S4"]);
        return { question: "What should the app be called?" };
      },
    },
  });
  t.after(() => service.close());
  const client = await connect(t, service.url);
  const { buildId, status } = await call(client, "submit_build", { spec });
  assert.equal(status, "accepted");
  const result = await untilBuild(client, buildId, complete, { view: "summary", includeSpec: true });
  const { question } = result;
  assert.deepEqual(result, {
    buildId, spec, status: "needs-clarification", stage: "verification-planning",
    scenario: "Ties within a family sort by ink name", question,
  });
  assert.match(question, /ascending alphabetical order by ink name within each family/);
  assert.match(question, /"Pilot Fuyu-gaki" before "Iroshizuku Tsuki-yo"/);
  assert.match(question, /Should "Iroshizuku Tsuki-yo" come first/);
  assert.equal(plans, 0);
  assert.equal(builders, 0);
  const original = buildDirectory(stateDir, buildId);
  assert.equal(await readFile(join(original, "spec.md"), "utf8"), spec);
  assert.deepEqual((await readdir(original)).sort(), ["build.json", "service-submission.json", "spec.md"]);

  const resubmitted = await call(client, "submit_build", { spec: corrected });
  assert.notEqual(resubmitted.buildId, buildId);
  const planned = await untilBuild(client, resubmitted.buildId, complete, { includeSpec: true });
  assert.equal(planned.stage, "planning");
  assert.equal(planned.spec, corrected);
  assert.equal(planned.checks.coverage.length, 4);
  assert.equal(plans, 1);
  assert.equal(builders, 1);
});

test("a restarted CLI service records interruption without changing a CLI build or a live service build", async t => {
  const { root, stateDir } = await fixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, spec);
  const cliBuild = await recordSubmission({ stateDir, specPath });
  const source = `
    import { startAppService } from ${JSON.stringify(serviceModule)};
    const service = await startAppService({stateDir: process.argv[1], port: 0,
      verificationPlanner: { plan: () => new Promise(() => {}) }});
    console.log(JSON.stringify({status: 'ready', url: service.url}));`;
  const worker = await startProcess(t, root, ["--input-type=module", "--eval", source, stateDir]);
  const first = await connect(t, worker.url);
  const request = { spec, requestId: "interrupted-submission" };
  const { buildId } = await call(first, "submit_build", request);
  await untilBuild(first, buildId, result => result.stage === "verification-planning");
  await first.close();

  const sibling = await startAppService({ stateDir, port: 0 });
  t.after(() => sibling.close());
  const observer = await connect(t, sibling.url);
  assert.equal((await call(observer, "get_build", { buildId })).status, "generating");
  await observer.close();
  await sibling.close();

  assert.equal(worker.child.kill("SIGKILL"), true);
  assert.deepEqual(await worker.exited, [null, "SIGKILL"]);
  const restarted = await startProcess(t, root, [cli, "serve", "--state-dir", stateDir, "--port", new URL(worker.url).port]);
  assert.equal(restarted.url, worker.url);
  const client = await connect(t, restarted.url);
  const interrupted = await call(client, "get_build", { buildId, includeSpec: true });
  assert.equal(interrupted.status, "failed");
  assert.equal(interrupted.stage, "verification-planning");
  assert.equal(interrupted.diagnostics[0].code, "build-interrupted");
  assert.equal(interrupted.spec, spec);
  assert.equal(interrupted.revisionId, undefined);
  assert.deepEqual(await call(client, "submit_build", request), { buildId, status: "failed" });
  assert.equal((await call(client, "get_build", { buildId: cliBuild.buildId })).status, "accepted");

  const { tools } = await client.listTools();
  const getBuild = tools.find(tool => tool.name === "get_build");
  assert.equal(getBuild.annotations.readOnlyHint, true);
  assert.deepEqual(getBuild.inputSchema.properties.view.enum, ["summary", "full"]);
  assert.equal(tools.find(tool => tool.name === "submit_build").annotations.readOnlyHint, false);
  for (const headers of [{ Host: "example.invalid" }, { Origin: "https://example.invalid" }]) {
    const status = await new Promise((resolve, reject) => {
      httpGet(restarted.url, { headers }, response => {
        response.resume();
        resolve(response.statusCode);
      }).once("error", reject);
    });
    assert.equal(status, 403);
  }
  const stream = await fetch(restarted.url, { headers: { Accept: "text/event-stream" } });
  assert.equal(stream.status, 405);
  assert.equal(stream.headers.get("allow"), "POST");
  await client.close();
  assert.equal(restarted.child.kill("SIGTERM"), true);
  assert.deepEqual(await restarted.exited, [0, null]);
});
