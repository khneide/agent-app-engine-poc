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
import { buildDirectory, recordSubmission } from "./build.mjs";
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
const revisedSpec = `${spec.replace("A new week has no entries", "An empty week has no entries")
  .replace("the operation returns workingSets equal to 0", "the operation reports 0 working sets")}
### Requirement: Report working sets per exercise
The app SHALL also expose workingSetsByExercise in weeklyTotals, including existing working sets.

#### Scenario: Read the new breakdown on earlier records
- **GIVEN** the user logged five bench press repetitions as a working set on 2026-12-01 using the base app's browser form
- **WHEN** the user calls weeklyTotals for ${weekStarting} on the updated app
- **THEN** workingSetsByExercise is {"bench press":1}
`;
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

async function untilBuild(client, buildId, match, includeSpec = false) {
  const deadline = Date.now() + 15_000;
  do {
    const result = await call(client, "get_build", { buildId, includeSpec });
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
  const submitted = spec.replaceAll("\n", "\r\n");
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
    verificationPlanner: { async plan({ spec, base, correction }) {
      plans += 1;
      if (!base) {
        assert.equal(spec, submitted);
        await gate;
        return { status: "planned", checks: [freshCheck] };
      }
      assert.equal(spec, revisedSpec);
      assert.equal(base.spec, submitted);
      assert.deepEqual(base.scenarios[0].retainedChecks, [freshCheck.steps]);
      if (!correction) return incomplete;
      observeCorrection(correction);
      await correctionGate;
      return { ...incomplete, checks: [freshCheck] };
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
  const pending = await untilBuild(second, accepted.buildId, result => result.stage === "verification-planning", true);
  assert.equal(pending.spec, submitted);
  assert.ok(!pending.revisionId);
  assert.equal((await call(second, "submit_build", { ...request, spec: revisedSpec })).status, "conflict");
  assert.equal(plans, 1);
  proceed();
  const published = await untilBuild(second, accepted.buildId, complete, true);
  assert.equal(published.status, "passed", published.message);
  assert.equal(published.spec, submitted);
  assert.equal(published.checks.digest, published.verification.checkDigest);
  assert.equal(published.verification.scenarios[0].status, "passed");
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
  const correction = await Promise.race([
    correctionRequested,
    delay(5_000, undefined, { ref: false }).then(() => assert.fail("Verification planning did not request a correction.")),
  ]);
  assert.deepEqual(correction, {
    previousDraft: incomplete,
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
  assert.deepEqual(JSON.parse(await readFile(join(buildDir, "verification-planning", "rejected-1.json"))), correction);
  await assert.rejects(access(join(buildDir, "workspace")), { code: "ENOENT" });
  await assert.rejects(access(join(buildDir, "checks.json")), { code: "ENOENT" });
  correct();
  const revised = await untilBuild(client, update.buildId, complete, true);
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
  assert.equal(revised.verification.scenarios.find(scenario => scenario.phase === "transition").status, "passed");
  assert.equal(plans, 3);
});

test("invalid and ambiguous specs receive actionable outcomes before builder work", async t => {
  const { stateDir } = await fixture(t);
  let plans = 0;
  let started = 0;
  const question = "Which counts should the running total include?";
  const corrected = spec.replace("The app SHALL expose", "Count working sets only. The app SHALL expose");
  const service = await startAppService({
    stateDir, port: 0,
    verificationPlanner: { plan({ spec }) {
      plans += 1;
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
  const ambiguous = await untilBuild(client, original.buildId, complete, true);
  assert.equal(ambiguous.status, "needs-clarification");
  assert.equal(ambiguous.stage, "verification-planning");
  assert.equal(ambiguous.question, question);
  assert.equal(ambiguous.scenario, "A new week has no entries");
  assert.equal(ambiguous.spec, spec);
  assert.equal(ambiguous.revisionId, undefined);
  assert.equal(started, 0);
  assert.equal((await call(client, "submit_build", { spec: corrected, requestId: "initial" })).status, "conflict");
  const resubmission = await call(client, "submit_build", { spec: corrected });
  assert.notEqual(resubmission.buildId, original.buildId);
  const result = await untilBuild(client, resubmission.buildId, complete, true);
  assert.equal(result.stage, "planning");
  assert.equal(result.spec, corrected);
  assert.equal(started, 1);
  assert.deepEqual(await call(client, "get_build", { buildId: original.buildId, includeSpec: true }), ambiguous);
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
  assert.equal(tools.find(tool => tool.name === "get_build").annotations.readOnlyHint, true);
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
