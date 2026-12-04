import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { revisePackage } from "../../engine/generate.mjs";
import { startAppService } from "../../engine/service.mjs";
import { generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";
import { addGatewayFixture, workoutMcpPath } from "./service-operation-fixture.mjs";
import { expectHistory, inBrowser, viewWeek, week } from "./workouts.mjs";

const spec = `# Workout App Gateway Specification

## Purpose

Log workout sets from a chat and check their history in the browser.

## Requirements

### Requirement: Log and find a working set
The app SHALL expose the write operation recordWorkoutSet with a date, exercise and repetition count and return saved true. The weeklyTotals read operation SHALL count working sets for the Monday supplied as weekStarting. The app SHALL show the saved set in browser history.

#### Scenario: Save a working set from chat
- **WHEN** the user logs five bench press repetitions on 2026-12-01 and then asks for the week of 2026-11-30
- **THEN** recordWorkoutSet returns saved true and weeklyTotals returns workingSets equal to 1
- **AND** the browser shows that set in its history
`;

const updatedSpec = `${spec}
### Requirement: List working exercises
The app SHALL expose a weeklyExercises read operation taking weekStarting and returning exercise names from the working sets, including those saved in the previous revision. The write operation SHALL require at least two characters in exercise names for new sets.

#### Scenario: List an exercise saved under the previous revision
- **GIVEN** a bench press working set was saved under the previous revision
- **WHEN** the updated app receives a weeklyExercises request for the week of 2026-11-30
- **THEN** the exercises list contains exactly bench press

#### Scenario: Reject an exercise with a one-character name
- **WHEN** recordWorkoutSet receives an exercise name containing only x
- **THEN** the operation reports a tool error
`;

const uiSpec = `# Workout Browser Specification

## Purpose

Find the current workout history through the browser.

## Requirements

### Requirement: An empty history is visible
The app SHALL show whether the selected week has any recorded sets through the browser.

#### Scenario: Open a week without records
- **WHEN** the user opens the week of 2026-11-30 with no records
- **THEN** the Working sets total is 0 and the browser shows No sets logged this week.
`;

const record = { date: "2026-12-01", exercise: "bench press", repetitions: 5 };
const history = [["2026-12-01", "bench press", "5", "working", "—"]];
const openWeek = { action: "open", path: `/?weekStarting=${week}` };
const totals = { action: "call", endpoint: workoutMcpPath, operation: "weeklyTotals", effect: "read", arguments: { weekStarting: week } };
const write = { action: "call", endpoint: workoutMcpPath, operation: "recordWorkoutSet", effect: "write", arguments: record };
const equalResult = expected => ({ action: "assert-result", comparison: "equals", expected });
const basePlan = {
  status: "planned",
  checks: [{ scenario: "S1", steps: [
    write, equalResult({ saved: true }), totals, equalResult({ workingSets: 1 }), openWeek,
    { action: "assert-table", name: "Set history", comparison: "equals", rows: history },
  ] }],
};

function builder({ revised = false, uiOnly = false, ...gatewayOptions } = {}) {
  return {
    identity: { provider: "scripted", model: "workout-operations" },
    plan: () => ({
      design: "Use the workout fixture and its existing database.", tasks: ["Install the app operations."],
      ...(revised && { interfaceChanges: "Add weeklyExercises and require longer exercise names.", migration: "Keep previously saved sets." }),
    }),
    async implement({ workspace }) {
      await writeWorkoutSource(workspace);
      if (uiOnly) {
        const routeFile = "pb_hooks/main.pb.js";
        const routes = await workspace.readSource(routeFile);
        await workspace.writeSource(routeFile, routes.split('\nrouterAdd("POST", "/mcp",')[0] + "\n");
        await workspace.writeSource("pb_hooks/app-surfaces.json", JSON.stringify({ browser: { path: "/" } }));
        await workspace.deleteSource("pb_hooks/mcp.js");
        return;
      }
      await addGatewayFixture(workspace, { revised, ...gatewayOptions });
    },
  };
}

async function withGateway(stateDir, exercise) {
  const service = await startAppService({ stateDir, port: 0 });
  const client = new Client({ name: "workout-gateway-test", version: "1.0.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(service.url)));
    await exercise(client, service);
  } finally {
    try { await client.close(); } finally { await service.close(); }
  }
}

async function call(client, name, args = {}) {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(reply.structuredContent, JSON.stringify(reply));
  assert.equal(Boolean(reply.isError), ["error", "conflict"].includes(reply.structuredContent.status));
  return reply.structuredContent;
}

test("one MCP connection discovers and routes current operations on real app revisions", async t => {
  const { root, stateDir, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  const revisedPath = join(root, "revised.md");
  await writeFile(specPath, spec);
  await writeFile(revisedPath, updatedSpec);
  const base = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    builder: builder(), verificationPlanner: { plan: () => basePlan },
  });
  assert.equal(base.status, "passed", base.message ?? base.verification.stderr);

  await withGateway(stateDir, async client => {
    const publicTools = (await client.listTools()).tools;
    assert.deepEqual(publicTools.map(tool => tool.name).sort(), [
      "change_app_data", "deploy_app", "describe_app", "get_build", "list_apps", "query_app", "submit_build",
    ]);
    assert.equal(publicTools.find(tool => tool.name === "query_app").annotations.readOnlyHint, true);
    assert.equal(publicTools.find(tool => tool.name === "change_app_data").annotations.readOnlyHint, false);

    const appId = "alpha";
    const alpha = await call(client, "deploy_app", { appId, revisionId: base.revisionId });
    assert.equal(alpha.status, "ready", JSON.stringify(alpha));
    const beta = await call(client, "deploy_app", { appId: "beta", revisionId: base.revisionId });
    assert.equal(beta.status, "ready", JSON.stringify(beta));
    const description = await call(client, "describe_app", { appId });
    assert.equal(description.revisionId, base.revisionId);
    assert.equal(description.surfaces.mcp.path, workoutMcpPath);
    assert.deepEqual(description.operations.map(({ name, effect }) => [name, effect]), [
      ["weeklyTotals", "read"], ["recordWorkoutSet", "write"],
    ]);
    const [readTool, writeTool] = description.operations;
    assert.match(readTool.description, /working sets/);
    assert.equal(readTool.inputSchema.properties.weekStarting.format, "date");
    assert.deepEqual(readTool.outputSchema.required, ["workingSets"]);
    assert.match(writeTool.description, /Log a working set/);
    assert.equal(writeTool.inputSchema.unevaluatedProperties, false);
    assert.deepEqual(writeTool.outputSchema.required, ["saved"]);

    const trace = join(stateDir, "apps", appId, "data", "mcp-dispatch.json");
    const invocations = async () => JSON.parse(await readFile(trace, "utf8"));
    const query = { appId, operation: readTool.name, arguments: { weekStarting: week } };
    const change = { appId, operation: writeTool.name, arguments: record };
    const wrote = await call(client, "change_app_data", { ...change, requestId: "log-bench-2026-12-01" });
    assert.deepEqual(wrote, { status: "ok", result: { saved: true } });
    assert.deepEqual(await call(client, "query_app", query), { status: "ok", result: { workingSets: 1 } });
    assert.deepEqual(await call(client, "query_app", { ...query, appId: "beta" }), { status: "ok", result: { workingSets: 0 } });
    await inBrowser(alpha.browserURL, "independent workout history after gateway write", async page => {
      await viewWeek(page, week);
      await expectHistory(page, week, history);
    });

    const before = await invocations();
    assert.deepEqual(before, [{ name: writeTool.name, requestId: "log-bench-2026-12-01" }, { name: readTool.name }]);
    const denied = [
      ["query_app", change, /write effect.*change_app_data/],
      ["change_app_data", { ...query, requestId: "wrong-effect" }, /read effect.*query_app/],
      ["query_app", { ...query, operation: "unknownTool" }, /Unknown operation.*describe_app/],
      ["query_app", { ...query, arguments: { weekStarting: "2026-02-30" } }, /Invalid arguments.*date/],
      ["change_app_data", { ...change, requestId: "bad-integer", arguments: { ...record, repetitions: 1.5 } }, /Invalid arguments.*integer/],
      ["change_app_data", { ...change, requestId: "unexpected-field", arguments: { ...record, extra: true } }, /Invalid arguments.*unevaluated/],
      ["change_app_data", { ...change, requestId: "false-schema", arguments: { ...record, weightUnit: "lb" } }, /Invalid arguments.*weightUnit.*schema is false/],
    ];
    for (const [tool, args, message] of denied) {
      const error = await call(client, tool, args);
      assert.equal(error.status, "error");
      assert.match(error.message, message);
    }
    assert.deepEqual(await invocations(), before, "the application did not receive the denied tool calls");

    const appRejected = await call(client, "query_app", { ...query, arguments: { weekStarting: "2026-12-01" } });
    assert.equal(appRejected.status, "error");
    assert.match(appRejected.message, /Provide weekStarting as a Monday/);
    assert.equal((await invocations()).length, before.length + 1);
    const invalidResult = await call(client, "query_app", { ...query, arguments: { weekStarting: "2026-12-07" } });
    assert.equal(invalidResult.status, "error");
    assert.match(invalidResult.message, /Invalid structured result for weeklyTotals: \/workingSets must be integer/);

    const revision = await revisePackage({
      stateDir, specPath: revisedPath, baseRevisionId: base.revisionId, maxRepairs: 0,
      builder: builder({ revised: true }),
      verificationPlanner: { plan: () => ({
        status: "planned",
        checks: [{ scenario: "S3", steps: [{ ...write, arguments: { ...record, exercise: "x" }, expectError: true }] }],
        transitions: [{ scenario: "S2", baseSteps: [write], candidateSteps: [
          { ...totals, operation: "weeklyExercises" }, equalResult({ exercises: ["bench press"] }),
        ] }],
      }) },
    });
    assert.equal(revision.status, "passed", revision.message ?? revision.verification?.stderr);
    const update = await call(client, "deploy_app", { appId, revisionId: revision.revisionId, expectedBase: base.revisionId });
    assert.equal(update.status, "ready", JSON.stringify(update));

    const current = await call(client, "describe_app", { appId });
    assert.equal(current.revisionId, revision.revisionId);
    assert.equal(current.operations.find(tool => tool.name === "weeklyExercises").effect, "read");
    assert.equal(current.operations.find(tool => tool.name === writeTool.name).inputSchema.properties.exercise.minLength, 2);
    assert.deepEqual((await call(client, "query_app", { ...query, operation: "weeklyExercises" })).result, { exercises: ["bench press"] });
    assert.deepEqual(await call(client, "change_app_data", { ...change, requestId: "log-bench-2026-12-01" }), wrote);
    assert.deepEqual(await call(client, "query_app", query), { status: "ok", result: { workingSets: 1 } });
    const oldArgs = { ...change, arguments: { ...record, exercise: "x" }, requestId: "old-schema" };
    const beforeUpdateWrite = await invocations();
    assert.match((await call(client, "change_app_data", oldArgs)).message, /Invalid arguments.*2 characters/);
    assert.deepEqual(await invocations(), beforeUpdateWrite, "the old schema was discarded even though it reused the schema ID");
    assert.deepEqual((await client.listTools()).tools, publicTools);
  });
});

test("an app commits write receipts with records and returns the original result on replay", async t => {
  const { root, stateDir, generate } = await generationFixture(t);
  const specPath = join(root, "receipts.md");
  await writeFile(specPath, spec.replace("return saved true.", "return saved true with a record ID."));
  const base = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0, builder: builder({ receiptCases: true }),
    verificationPlanner: { plan: () => ({ status: "planned", checks: [{
      scenario: "S1", steps: [write, { ...equalResult(true), path: ["saved"] }, ...basePlan.checks[0].steps.slice(2)],
    }] }) },
  });
  assert.equal(base.status, "passed", base.message ?? base.verification?.stderr);
  const checkedWrite = base.verification.scenarios[0].steps[0];
  assert.equal(checkedWrite.status, "passed");
  assert.equal(checkedWrite.replayVerified, true);
  assert.deepEqual(checkedWrite.expected, checkedWrite.observed);
  assert.match(checkedWrite.observed.structuredContent.id, /^[a-z0-9]{15}$/);

  const appId = "receipts";
  const query = { appId, operation: totals.operation, arguments: totals.arguments };
  const shared = { appId, operation: write.operation, arguments: record, requestId: "concurrent-retry" };
  const reordered = {
    ...shared, arguments: { repetitions: record.repetitions, exercise: record.exercise, date: record.date },
  };
  const lost = {
    ...shared, requestId: "lost-reply",
    arguments: { date: "2026-12-02", exercise: "row", repetitions: 6 },
  };
  const failed = {
    ...shared, requestId: "rolled-back",
    arguments: { date: "2026-12-03", exercise: "rollback fixture", repetitions: 7 },
  };
  const lostRow = ["2026-12-02", "row", "6", "working", "—"];
  let originallySaved;

  await withGateway(stateDir, async (client, service) => {
    const app = await call(client, "deploy_app", { appId, revisionId: base.revisionId });
    assert.equal(app.status, "ready", JSON.stringify(app));
    const second = new Client({ name: "concurrent-write-test", version: "1.0.0" });
    try {
      await second.connect(new StreamableHTTPClientTransport(new URL(service.url)));
      const [initial, replay] = await Promise.all([
        call(client, "change_app_data", shared),
        call(second, "change_app_data", reordered),
      ]);
      assert.equal(initial.status, "ok", JSON.stringify(initial));
      assert.deepEqual(replay, initial);
      assert.deepEqual(Object.keys(initial).sort(), ["result", "status"]);
      assert.match(initial.result.id, /^[a-z0-9]{15}$/);
      originallySaved = initial;
    } finally {
      await second.close();
    }

    const dropped = await call(client, "change_app_data", lost);
    assert.equal(dropped.status, "error", JSON.stringify(dropped));
    assert.match(dropped.message, /terminated|fetch failed|premature|socket|connection/i);
    assert.equal(dropped.result, undefined);
    assert.deepEqual(await call(client, "query_app", query), { status: "ok", result: { workingSets: 2 } });

    const rollback = await call(client, "change_app_data", failed);
    assert.equal(rollback.status, "error");
    assert.match(rollback.message, /Fixture failed after saving/);
    await inBrowser(app.browserURL, "records after the interrupted reply and rolled-back write", async page => {
      await viewWeek(page, week);
      await expectHistory(page, week, [lostRow, ...history]);
    });
  });

  await withGateway(stateDir, async client => {
    const app = await call(client, "describe_app", { appId });
    assert.equal(app.availability, "ready", JSON.stringify(app));
    assert.deepEqual(await call(client, "change_app_data", reordered), originallySaved);
    const replay = await call(client, "change_app_data", lost);
    assert.equal(replay.status, "ok", JSON.stringify(replay));
    assert.match(replay.result.id, /^[a-z0-9]{15}$/);
    assert.notEqual(replay.result.id, originallySaved.result.id);
    assert.deepEqual(await call(client, "change_app_data", lost), replay);
    const conflict = await call(client, "change_app_data", {
      ...lost, arguments: { ...lost.arguments, repetitions: 99 },
    });
    assert.equal(conflict.status, "conflict");
    assert.equal(conflict.code, "request-id-conflict");
    assert.match(conflict.message, /different write/);
    assert.deepEqual(await call(client, "query_app", query), { status: "ok", result: { workingSets: 2 } });
    await inBrowser(app.browserURL, "records after restart and replay", async page => {
      await viewWeek(page, week);
      await expectHistory(page, week, [lostRow, ...history]);
    });

    const applied = await call(client, "change_app_data", {
      ...failed, arguments: { ...failed.arguments, exercise: "press" },
    });
    assert.equal(applied.status, "ok", "a rolled-back write leaves no receipt");
    assert.deepEqual(await call(client, "query_app", query), { status: "ok", result: { workingSets: 3 } });
  });
});

test("derived verification rejects a write without transactional replay support", async t => {
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "receipts.md");
  await writeFile(specPath, spec);
  for (const declareReplay of [false, true]) {
    const result = await generate({
      specPath, runnerPath: undefined, maxRepairs: 0,
      builder: builder({ receipts: false, declareReplay }),
      verificationPlanner: { plan: () => basePlan },
    });
    assert.equal(result.status, "failed", JSON.stringify(result));
    assert.match(result.verification.stderr, declareReplay
      ? /did not return a write receipt/
      : /all declared writes to support transactional receipts/);
    if (!declareReplay) {
      assert.match(result.verification.stderr, /recordWorkoutSet.*tools\/list.*annotations\.idempotentHint.*app-engine-write\.js/);
    }
    assert.equal(result.revisionId, undefined);
  }
});

test("a browser-only package stays discoverable with no operations", async t => {
  const { root, stateDir, generate } = await generationFixture(t);
  const specPath = join(root, "browser.md");
  await writeFile(specPath, uiSpec);
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    builder: builder({ uiOnly: true }),
    verificationPlanner: { plan: () => ({ status: "planned", checks: [{ scenario: "S1", steps: [
      openWeek, { action: "assert-text", role: "status", name: "Working sets", comparison: "equals", expected: "0" },
      { action: "assert-visible", text: "No sets logged this week." },
    ] }] }) },
  });
  assert.equal(result.status, "passed", result.message ?? result.verification?.stderr);
  await withGateway(stateDir, async client => {
    const appId = "browser-only";
    const app = await call(client, "deploy_app", { appId, revisionId: result.revisionId });
    assert.equal(app.status, "ready", JSON.stringify(app));
    const description = await call(client, "describe_app", { appId });
    assert.deepEqual(description.surfaces, { browser: { path: "/" } });
    assert.equal(description.browserURL, app.browserURL);
    assert.equal(description.availability, "ready");
    assert.deepEqual(description.operations, []);
    assert.match((await call(client, "query_app", { appId, operation: "weeklyTotals", arguments: {} })).message, /no MCP surface/);
  });
});

test("derived verification rejects an app operation with no declared effect", async t => {
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, spec);
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    builder: builder({ declareWrite: false }), verificationPlanner: { plan: () => basePlan },
  });
  assert.equal(result.status, "failed");
  assert.match(result.verification.stderr, /recordWorkoutSet must declare its effect using annotations\.readOnlyHint/);
  assert.equal(result.revisionId, undefined);
});
