import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Agent } from "undici";
import { buildDirectory, inspectBuild } from "./build.mjs";
import { generatePackage } from "./generate.mjs";
import { createMastraVerificationPlanner } from "./mastra-verifier.mjs";
import { deriveVerification, extractScenarios, readFrozenChecks, revisionVerificationPlanSchema } from "./verification-plan.mjs";

const spec = `# Inventory Specification

## Purpose

Keep workshop stock counts between sessions so a workshop owner can review the latest quantities.

## Requirements

### Requirement: View stock counts
The app SHALL list the latest recorded count through the browser UI.

#### Scenario: Empty stock counts
- **WHEN** a user opens a new inventory
- **THEN** the browser shows the text "No parts"

#### Scenario: View a saved part
- **WHEN** the user saves 3 for a M6 nut
- **THEN** the Stock table shows a M6 nut with count 3
`;

const empty = {
  scenario: "S1",
  steps: [{ action: "open", path: "/" }, { action: "assert-visible", text: "No parts" }],
};
const save = [
  { action: "open", path: "/" },
  { action: "fill", label: "Part", value: "M6 nut" },
  { action: "fill", label: "Count", value: "3" },
  { action: "click", role: "button", name: "Save" },
];
const stock = { action: "assert-table", name: "Stock", rows: [["M6 nut", "3"]], comparison: "equals" };
const saved = { scenario: "S2", steps: [...save, stock] };
const plan = { status: "planned", checks: [empty, saved] };
const savedTransition = { scenario: "S2", baseSteps: save, candidateSteps: [empty.steps[0], stock] };

async function fixture(t, input = spec) {
  const root = await mkdtemp(join(tmpdir(), "engine-derived-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const specPath = join(root, "spec.md");
  await writeFile(specPath, input);
  return { root, specPath, stateDir: join(root, "state") };
}

async function legacyRevision(t, submitted, checks) {
  const { root } = await fixture(t, submitted);
  const digest = bytes => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const spec = Buffer.from(submitted);
  const specDigest = digest(spec);
  const scenarios = extractScenarios(submitted);
  const cases = checks.map(({ scenario: id, steps }) => {
    const { requirementText, ...scenario } = scenarios.find(item => item.id === id);
    return { scenario, steps };
  });
  const bytes = JSON.stringify({ version: 1, specDigest, cases, changes: [] });
  const path = "checks.json";
  await writeFile(join(root, path), bytes);
  return { buildDir: root, revisionId: "legacy", spec, checks: { path, digest: digest(bytes), specDigest } };
}

test("the verifier receives the exact accepted spec and freezes checks before provisioning the builder workspace", async t => {
  const submitted = spec.replaceAll("\n", "\r\n");
  const { stateDir, specPath } = await fixture(t, submitted);
  let calls = 0;
  let checkIdentity;
  const result = await generatePackage({
    stateDir, specPath,
    verificationPlanner: {
      identity: { provider: "scripted", model: "independent-checks" },
      async plan(input) {
        calls += 1;
        assert.equal(input.spec, submitted);
        assert.deepEqual(input.scenarios.map(scenario => scenario.name), ["Empty stock counts", "View a saved part"]);
        await writeFile(specPath, "The caller edited the original.");
        return plan;
      },
    },
    builder: {
      identity: { provider: "scripted", model: "builder" },
      async plan({ workspace }) {
        assert.equal(workspace.inputs.spec, submitted);
        assert.ok(!(await workspace.listInputs()).some(path => path.includes("checks")));
        const buildDir = join(workspace.sourceDir, "..", "..");
        const record = JSON.parse(await readFile(join(buildDir, "build.json")));
        assert.equal(record.stage, "planning");
        checkIdentity = record.checks;
        const frozen = await readFrozenChecks(buildDir, checkIdentity);
        assert.deepEqual(frozen.cases.map(item => item.steps), [empty.steps, saved.steps]);
        return { question: "Which time zone applies to the dates?" };
      },
    },
  });
  assert.equal(calls, 1, JSON.stringify(result));
  assert.equal(result.status, "needs-clarification", result.message);
  assert.equal(result.stage, "planning");
  assert.deepEqual(result.checks, checkIdentity);
  const buildDir = buildDirectory(stateDir, result.buildId);
  assert.equal((await inspectBuild({ stateDir, buildId: result.buildId, spec: true })).toString(), submitted);
  await writeFile(join(buildDir, checkIdentity.path), "{}");
  await assert.rejects(readFrozenChecks(buildDir, checkIdentity), /differ from their recorded digest/);
});

test("valid terminal outcomes stop immediately and invalid drafts exhaust the correction budget before builder work", async t => {
  for (const outcome of [
    { status: "needs-clarification", scenario: "S2", question: "Which amount should be shown after recounting?" },
    { status: "unsupported", scenario: "S2", reason: "The requested screen-reader audio is unavailable to the browser interpreter." },
    { status: "planned", checks: [empty] },
    { status: "planned", checks: [empty, { scenario: "S2", steps: [{ action: "execute", command: "touch forbidden" }] }] },
  ]) {
    await t.test(outcome.status + " " + (outcome.question ?? outcome.reason ?? outcome.checks.length), async t => {
      const { stateDir, specPath } = await fixture(t);
      const builder = { get identity() { assert.fail("The builder should not start"); } };
      const requests = [];
      const result = await generatePackage({
        stateDir, specPath, builder, verificationPlanner: { plan(input) { requests.push(input); return outcome; } },
      });
      assert.equal(result.stage, "verification-planning", JSON.stringify(result));
      assert.equal(result.revisionId, undefined);
      assert.equal(result.checks, undefined);
      assert.equal(result.status, outcome.status === "needs-clarification" ? outcome.status : "failed");
      if (outcome.status === "needs-clarification") {
        assert.equal(result.scenario, "View a saved part");
        assert.equal(result.question, outcome.question);
      }
      if (outcome.status === "unsupported") {
        assert.deepEqual(result.diagnostics, [{
          code: "unsupported-scenario", scenario: "View a saved part", message: outcome.reason,
        }]);
      }
      if (outcome.checks?.length === 1) assert.match(result.message, /does not cover scenario View a saved part/);
      const buildDir = buildDirectory(stateDir, result.buildId);
      const evidenceDir = join(buildDir, "verification-planning");
      assert.equal(requests[0].correction, undefined);
      if (outcome.status === "planned") {
        assert.equal(requests.length, 2);
        assert.deepEqual(requests[1].correction, { previousDraft: outcome, diagnostics: result.diagnostics });
        assert.deepEqual((await readdir(evidenceDir)).sort(), ["rejected-1.json", "rejected-2.json"]);
        for (const number of [1, 2]) {
          const path = join(evidenceDir, `rejected-${number}.json`);
          assert.deepEqual(JSON.parse(await readFile(path)), requests[1].correction);
          assert.equal((await stat(path)).mode & 0o777, 0o600);
        }
        assert.equal((await stat(evidenceDir)).mode & 0o777, 0o700);
      } else {
        assert.equal(requests.length, 1);
        await assert.rejects(access(evidenceDir), { code: "ENOENT" });
      }
      await assert.rejects(access(join(buildDir, "workspace")), { code: "ENOENT" });
      await assert.rejects(access(join(buildDir, "checks.json")), { code: "ENOENT" });
      assert.deepEqual(await inspectBuild({ stateDir, buildId: result.buildId }), result);
    });
  }
});

test("a provider failure stops planning and keeps its diagnostic even after a rejected draft", async t => {
  const failure = "omlx model request failed: server unavailable";
  for (const rejectFirst of [false, true]) {
    await t.test(rejectFirst ? "on correction" : "on initial planning", async t => {
      const { stateDir, specPath } = await fixture(t);
      let requests = 0;
      const result = await generatePackage({
        stateDir, specPath,
        builder: { get identity() { assert.fail("The builder should not start"); } },
        verificationPlanner: { plan() {
          requests += 1;
          if (rejectFirst && requests === 1) return { status: "planned", checks: [empty] };
          throw new Error(failure);
        } },
      });
      assert.equal(result.status, "failed");
      assert.equal(result.stage, "verification-planning");
      assert.equal(result.message, failure);
      assert.equal(requests, rejectFirst ? 2 : 1);
      const path = join(buildDirectory(stateDir, result.buildId), "verification-planning");
      if (rejectFirst) assert.deepEqual(await readdir(path), ["rejected-1.json"]);
      else await assert.rejects(access(path), { code: "ENOENT" });
    });
  }
});

test("verification planning rejects visible-text substitutes for browser outcomes", async t => {
  const submission = `# Sample Listing Specification

## Purpose

Browse sample names and their assigned families in a browser to compare catalog entries.

## Requirements

### Requirement: Browse the listing page
The browser page SHALL show the samples, their color, and their family.

#### Scenario: View the populated listing
- **WHEN** the user opens the browser listing
- **THEN** the page shows three rows sorted by name
- **AND** each row also shows the associated family
- **AND** the names render in their colors #196e46, #1e3a8a, and #9e2b25 respectively

#### Scenario: View the empty listing
- **WHEN** the user opens the browser listing without saved samples
- **THEN** the page shows no sample rows
`;
  const { stateDir, specPath } = await fixture(t, submission);
  let correction;
  const result = await generatePackage({
    stateDir, specPath,
    builder: { get identity() { assert.fail("The builder should not start"); } },
    verificationPlanner: {
      plan({ scenarios, correction: retry }) {
        correction = retry;
        assert.equal(scenarios[0].browserObservations.length, 2);
        assert.equal(scenarios[1].browserObservations.length, 1);
        return {
          status: "planned",
          checks: [
            { scenario: "S1", steps: [empty.steps[0], { action: "assert-visible", text: "Falcon", count: 2 }] },
            { scenario: "S2", steps: [empty.steps[0], { action: "assert-visible", text: "No samples" }] },
          ],
        };
      },
    },
  });
  assert.equal(result.status, "failed", JSON.stringify(result.diagnostics ?? result.message));
  assert.equal(result.stage, "verification-planning");
  assert.equal(result.revisionId, undefined);
  const [colors, rows, emptyRows] = result.diagnostics;
  assert.deepEqual(correction.diagnostics, result.diagnostics);
  assert.equal(colors.code, "missing-browser-assertion");
  assert.equal(colors.scenarioId, "S1");
  assert.equal(colors.scenario, "View the populated listing");
  assert.match(colors.message, /assert-color.*rgb\(25, 110, 70\)/);
  assert.equal(rows.scenario, "View the populated listing");
  assert.match(rows.message, /assert-table.*exactly 3 data rows.*specified row order.*associated values/);
  assert.equal(emptyRows.scenario, "View the empty listing");
  assert.equal(emptyRows.scenarioId, "S2");
  assert.match(emptyRows.message, /assert-table.*exactly 0 data rows/);
  const buildDir = buildDirectory(stateDir, result.buildId);
  await assert.rejects(access(join(buildDir, "workspace")), { code: "ENOENT" });
  await assert.rejects(access(join(buildDir, "checks.json")), { code: "ENOENT" });
});

test("a browser plan must compare complete ordered rows and all specified color targets", async t => {
  const submission = spec.replace("the Stock table shows a M6 nut with count 3", [
    "the Stock table shows exactly two ordered rows",
    "- **AND** each row shows the part name beside its count",
    "- **AND** both names render in color #123",
  ].join("\n"));
  const colors = ["M6 nut", "M8 nut"].map(text => ({ action: "assert-color", text, expected: "#112233" }));
  const rows = [["M6 nut", "3"], ["M8 nut", "4"]];
  const validTable = { ...stock, rows };
  for (const [table, colorSteps, message] of [
    [{ ...validTable, comparison: "contains" }, colors, /specified row order/],
    [{ ...validTable, rows: [["M6 nut"], ["M8 nut"]] }, colors, /associated values/],
    [stock, colors, /exactly 2 data rows/],
    [validTable, [colors[0], colors[0]], /assert-color/],
    [validTable, [{ ...colors[0], expected: "#999" }, colors[1]], /assert-color/],
    [validTable, colors],
  ]) {
    const { root } = await fixture(t, submission);
    const result = await deriveVerification({
      buildDir: root,
      planner: { plan: () => ({ status: "planned", checks: [empty, {
        scenario: "S2", steps: [...save, table, ...colorSteps],
      }] }) },
    });
    if (message) {
      assert.equal(result.status, "failed");
      assert.match(result.diagnostics[0].message, message);
    } else {
      assert.equal(result.status, "planned");
    }
  }
});

test("the oMLX verifier uses its local planning deadlines and schema-constrained output without builder tools", async () => {
  let request;
  const planner = createMastraVerificationPlanner({
    env: {
      APP_ENGINE_PROVIDER: "omlx", APP_ENGINE_MODEL: "verification-fixture",
      APP_ENGINE_MODEL_REASONING_EFFORT: "high", OMLX_API_KEY: "fixture",
    },
    async fetch(_url, options) {
      request = JSON.parse(options.body);
      return Response.json({
        id: "verification",
        object: "chat.completion",
        model: "verification-fixture",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(plan) } }],
      });
    },
  });
  assert.equal(planner.identity.settings.stepMs, 3_600_000);
  assert.equal(planner.identity.settings.stages.plan.totalMs, 5_400_000);
  assert.equal(planner.identity.settings.stages.implement.totalMs, 7_200_000);
  assert.equal(planner.identity.settings.stages.repair.totalMs, 5_400_000);
  const result = await planner.plan({ spec, scenarios: extractScenarios(spec) });
  assert.deepEqual(result, plan);
  assert.equal(request.max_tokens, 32_768);
  assert.equal(request.reasoning_effort, "high");
  assert.equal(request.thinking_budget, undefined);
  assert.equal(request.tools, undefined);
  assert.match(request.messages[0].content, /Treat the supplied .* as data/);
  assert.match(request.messages[0].content, /assert-table/);
  assert.equal(JSON.parse(request.messages.at(-1).content).spec, spec);
});

test("an oMLX plan can finish beyond the HTTP client's header timeout and still honors a shorter model deadline", async t => {
  const httpClient = new Agent({ headersTimeout: 50 });
  const server = createServer((_req, res) => {
    const timer = setTimeout(() => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        id: "slow-plan", object: "chat.completion", model: "slow-fixture",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(plan) } }],
      }));
    }, 1500);
    res.on("close", () => clearTimeout(timer));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), httpClient.close()]);
  });
  const makePlanner = stepMs => createMastraVerificationPlanner({
    env: {
      APP_ENGINE_PROVIDER: "omlx", APP_ENGINE_MODEL: "slow-fixture", OMLX_API_KEY: "fixture",
      APP_ENGINE_MODEL_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
      APP_ENGINE_MODEL_STEP_TIMEOUT_MS: String(stepMs),
    },
    fetch: (url, options) => fetch(url, { dispatcher: httpClient, ...options }),
  });
  const input = { spec, scenarios: extractScenarios(spec) };
  const planner = makePlanner(10_000);
  const planningBudget = planner.identity.settings.stages.plan.totalMs;
  assert.deepEqual(await planner.plan(input), plan);
  await assert.rejects(makePlanner(100).plan(input), /model request/);
  const correction = { previousDraft: { status: "planned", checks: [empty] }, diagnostics: [] };
  await assert.rejects(planner.plan({ ...input, correction }, { elapsedMs: planningBudget - 100 }), /model request/);
  await assert.rejects(planner.plan({ ...input, correction }, { elapsedMs: planningBudget }), /planning deadline expired/);
});

test("the Mastra verifier requires a transition in a planned revision response", async () => {
  const revisionPlan = {
    status: "planned",
    checks: [empty],
    transitions: [{ scenario: "S2", baseSteps: save, candidateSteps: [empty.steps[0], stock] }],
  };
  let request;
  let output = revisionPlan;
  const planner = createMastraVerificationPlanner({
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "verification-fixture" },
    async fetch(_url, options) {
      request = JSON.parse(options.body);
      return Response.json({
        id: "revision-verification",
        object: "chat.completion",
        model: "verification-fixture",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(output) } }],
      });
    },
  });
  const input = {
    spec, scenarios: extractScenarios(spec), base: { revisionId: "base", spec, scenarios: [] },
  };
  assert.deepEqual(await planner.plan(input), revisionPlan);
  const prompt = request.messages.map(message => message.content).join("\n");
  assert.match(prompt, /"required":\s*\["status",\s*"checks",\s*"transitions"\]/);
  assert.match(prompt, /"transitions":\s*\{[^}]*"minItems":\s*1/);
  assert.equal(revisionVerificationPlanSchema.safeParse({ ...revisionPlan, transitions: [] }).success, false);
  output = plan;
  await assert.rejects(planner.plan(input), /model request|complete declarative plan/);
  output = { status: "needs-clarification", scenario: "S2", question: "Which bin is used?" };
  assert.deepEqual(await planner.plan(input), output);
});

test("update checks preserve retained expectations and require a candidate observation after base writes", async t => {
  const old = await fixture(t);
  const initial = await deriveVerification({ buildDir: old.root, planner: { plan: () => plan } });
  const base = { buildDir: old.root, checks: initial.checks, spec: Buffer.from(spec), revisionId: "base" };
  const changed = spec.replace("count 3", "count 3 and bin A");
  const current = await fixture(t, changed);
  const transition = {
    scenario: "S2",
    baseSteps: save,
    candidateSteps: [{ action: "open", path: "/" }, { ...stock, rows: [["M6 nut", "3", "A"]] }],
  };
  const changedExpectation = { baseScenario: "B2", scenario: "S2", reason: "The revision adds bin A to the stock row." };
  let planningInput;
  const result = await deriveVerification({
    buildDir: current.root, base,
    planner: {
      plan(input) {
        planningInput = input;
        return { status: "planned", checks: [], transitions: [transition], baseChanges: [changedExpectation] };
      },
    },
  });
  assert.deepEqual(planningInput.scenarios.map(item => item.id), ["S2"]);
  assert.deepEqual(planningInput.base.scenarios.map(item => item.id), ["B2"]);
  assert.deepEqual(planningInput.base.coverage, { B1: { status: "retained", currentScenario: "S1" }, B2: { status: "retained" } });
  assert.ok(!JSON.stringify(planningInput).includes("assert-table"));
  const frozen = await readFrozenChecks(current.root, result.checks);
  assert.deepEqual(frozen.cases.map(item => item.scenario.name), ["Empty stock counts", "View a saved part"]);
  assert.deepEqual(frozen.cases[0].steps, empty.steps);
  assert.deepEqual(frozen.cases[1].baseSteps, transition.baseSteps);
  assert.deepEqual(frozen.cases[1].candidateSteps, transition.candidateSteps);
  assert.equal(frozen.changes[0].reason, changedExpectation.reason);
  assert.equal(result.checks.baseCheckDigest, initial.checks.digest);

  const broken = await fixture(t, changed);
  const rejected = await deriveVerification({
    buildDir: broken.root, base,
    planner: { plan: () => ({
      status: "planned", checks: [], baseChanges: [changedExpectation], transitions: [{
        scenario: "S2",
        baseSteps: [{ action: "call", operation: "saveCount", effect: "write", arguments: {}, saveAs: "created" }],
        candidateSteps: [{ action: "assert-result", result: "created", comparison: "equals", expected: "M6 nut" }],
      }],
    }) },
  });
  assert.equal(rejected.status, "failed");
  assert.equal(rejected.diagnostics[0].scenarioId, "S2");
  assert.match(rejected.message, /needs an operation call against the current process/);

  const later = await fixture(t, changed);
  const again = await deriveVerification({
    buildDir: later.root,
    base: { buildDir: current.root, checks: result.checks, spec: Buffer.from(changed), revisionId: "next" },
    planner: { plan: () => ({ status: "planned", checks: [], transitions: [transition] }) },
  });
  assert.deepEqual(again.checks.coverage.map(item => item.phase), ["retained", "transition"]);
});

test("unchanged scenarios need new checks when their requirement contract changes", async t => {
  const legacy = await legacyRevision(t, spec, plan.checks);
  const revised = spec.replace("latest recorded count", "latest recorded count in the enabled stockroom");
  const current = await fixture(t, revised);
  const result = await deriveVerification({
    buildDir: current.root, base: legacy,
    planner: { plan(input) {
      assert.deepEqual(input.scenarios.map(item => item.id), ["S1", "S2"]);
      assert.deepEqual(input.coverage, { S1: "needs-check", S2: "needs-check" });
      assert.deepEqual(input.base.scenarios.map(item => [item.id, item.requirementSource]), [["B1", "R1"], ["B2", "R1"]]);
      assert.deepEqual(input.base.requirements, [{ id: "R1", name: "View stock counts",
        text: "The app SHALL list the latest recorded count through the browser UI." }]);
      assert.match(input.requirements[0].text, /enabled stockroom/);
      assert.equal(input.base.relatedChecks, undefined);
      return { status: "planned", checks: [empty], transitions: [savedTransition], baseChanges: [
        { baseScenario: "B2", scenario: "S2", reason: "Only the enabled stockroom supplies the count." },
      ] };
    } },
  });
  const frozen = await readFrozenChecks(current.root, result.checks);
  assert.deepEqual(result.checks.coverage.map(item => [item.scenarioId, item.phase]), [
    ["S1", "candidate"], ["B1", "retained"], ["S2", "transition"],
  ]);
  assert.match(frozen.cases[0].scenario.requirementText, /enabled stockroom/);
  assert.deepEqual(frozen.cases[1].steps, empty.steps);
  assert.doesNotMatch(frozen.cases[1].scenario.requirementText, /enabled stockroom/);
});

test("a frozen v1 browser check needs the newly required observation and remains in the plan", async t => {
  const submitted = spec.replace("the Stock table shows a M6 nut with count 3",
    "the Stock table shows exactly one data row with the M6 nut and count 3");
  const textOnly = { scenario: "S2", steps: [...save, { action: "assert-visible", text: "M6 nut" }] };
  const legacy = await legacyRevision(t, submitted, [empty, textOnly]);
  const current = await fixture(t, submitted);
  const result = await deriveVerification({
    buildDir: current.root, base: legacy,
    planner: { plan(input) {
      assert.deepEqual(input.coverage, { S1: "retained", S2: "needs-check" });
      assert.deepEqual(input.base.coverage, { B1: { status: "retained", currentScenario: "S1" },
        B2: { status: "needs-check", currentScenario: "S2" } });
      assert.deepEqual(input.base.scenarios, []);
      const [work] = input.scenarios;
      assert.equal(work.id, "S2");
      assert.deepEqual(work.browserObservations, ["use assert-table to check exactly 1 data rows"]);
      assert.ok(!JSON.stringify(input).includes("assert-visible"));
      return { status: "planned", checks: [saved], transitions: [savedTransition] };
    } },
  });
  const frozen = await readFrozenChecks(current.root, result.checks);
  assert.deepEqual(result.checks.coverage.map(item => [item.scenarioId, item.phase]), [
    ["S2", "candidate"], ["S1", "retained"], ["S2", "retained"], ["S2", "transition"],
  ]);
  assert.deepEqual(frozen.cases[2].steps, textOnly.steps);
  assert.deepEqual(frozen.cases[0].steps, saved.steps);
});

test("an accepted base without declarative checks leaves current and unmatched prior work", async t => {
  const revised = spec.replace("Empty stock counts", "New stock counts");
  const current = await fixture(t, revised);
  const result = await deriveVerification({
    buildDir: current.root, base: { revisionId: "legacy-script", spec: Buffer.from(spec) },
    planner: { plan(input) {
      assert.deepEqual(input.scenarios.map(item => item.id), ["S1", "S2"]);
      assert.deepEqual(input.base.scenarios.map(item => item.id), ["B1"]);
      assert.deepEqual(input.base.coverage, { B1: { status: "needs-check" },
        B2: { status: "needs-check", currentScenario: "S2" } });
      if (input.correction) {
        assert.equal(input.correction.diagnostics[0].code, "missing-base-scenario-coverage");
        assert.equal(input.correction.diagnostics[0].scenarioId, "B1");
      }
      return { status: "planned", checks: [empty], transitions: [savedTransition],
        ...(input.correction && { baseChecks: [{ ...empty, scenario: "B1" }] }) };
    } },
  });
  assert.deepEqual(result.checks.coverage.map(item => [item.scenarioId, item.phase]), [
    ["S1", "candidate"], ["B1", "retained"], ["S2", "transition"],
  ]);
});

test("a covered scenario can supply the required transition without replanning ordinary checks", async t => {
  const legacy = await legacyRevision(t, spec, plan.checks);
  const current = await fixture(t);
  const result = await deriveVerification({
    buildDir: current.root, base: legacy,
    planner: { plan(input) {
      assert.deepEqual(input.scenarios, []);
      assert.deepEqual(input.coverage, { S1: "retained", S2: "retained" });
      assert.equal(input.transitionScenario.id, "S2");
      assert.ok(!JSON.stringify(input.base).includes('"action"'));
      if (input.correction) {
        assert.equal(input.correction.diagnostics[0].code, "outside-planning-scope");
        assert.equal(input.correction.diagnostics[0].scenarioId, "S1");
      }
      return { status: "planned", checks: input.correction ? [] : [empty], transitions: [savedTransition] };
    } },
  });
  assert.deepEqual(result.checks.coverage.map(item => [item.scenarioId, item.phase]), [
    ["S1", "retained"], ["S2", "retained"], ["S2", "transition"],
  ]);

  for (const [transitions, message] of [
    [[], /requires a transition/],
    [[{ ...savedTransition, baseSteps: [empty.steps[0]] }], /write data through the base package/],
  ]) {
    const invalid = await fixture(t);
    const rejected = await deriveVerification({ buildDir: invalid.root, base: legacy,
      planner: { plan: () => ({ status: "planned", checks: [], transitions }) } });
    assert.equal(rejected.status, "failed");
    assert.match(rejected.message, message);
    await assert.rejects(access(join(invalid.root, "checks.json")), { code: "ENOENT" });
  }
});

test("earlier checks cannot acquire coverage from an altered base specification", async t => {
  const legacy = await legacyRevision(t, spec, plan.checks);
  const altered = spec.replace("latest recorded count", "largest recorded count");
  const current = await fixture(t, altered);
  await assert.rejects(deriveVerification({
    buildDir: current.root, base: { ...legacy, spec: Buffer.from(altered) },
    planner: { plan() { assert.fail("Check provenance must be established before the planner starts"); } },
  }), /retained base spec differs from the specification exercised by its frozen checks/);
});
