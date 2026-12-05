import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Agent } from "undici";
import { buildDirectory, inspectBuild } from "./build.mjs";
import { generatePackage } from "./generate.mjs";
import { createMastraVerificationPlanner } from "./mastra-verifier.mjs";
import { browserOutcomes } from "./verification-browser-outcomes.mjs";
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

function corrected(section, { scenario, ...entry }) {
  return { status: "corrected", [section]: [{ scenario, entries: [entry] }] };
}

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

test("a legacy revision with retained checks still needs clarification for an unchanged contradiction", async t => {
  const submitted = await readFile(new URL("../acceptance/ink-swatch-log/sort-contract.md", import.meta.url), "utf8");
  const retainedTie = { scenario: "S3", steps: [
    { action: "open", path: "/" },
    { action: "assert-table", comparison: "equals", rows: [["Pilot Fuyu-gaki"], ["Iroshizuku Tsuki-yo"]] },
  ] };
  const base = await legacyRevision(t, submitted, [retainedTie]);
  const update = submitted.replace("Browse saved ink swatches", "Browse a personal collection of ink swatches");
  assert.deepEqual(extractScenarios(update), extractScenarios(submitted));
  const { root } = await fixture(t, update);
  const result = await deriveVerification({
    buildDir: root, base, planner: { plan() { assert.fail("The planner started despite the contradiction."); } },
  });
  assert.equal(result.status, "needs-clarification");
  assert.equal(result.scenario, "Ties within a family sort by ink name");
  assert.deepEqual(await readdir(root), ["spec.md"]);
});

test("the contract is checked before builder generation with a scripted acceptance runner", async t => {
  const submitted = await readFile(new URL("../acceptance/ink-swatch-log/sort-contract.md", import.meta.url), "utf8");
  const { root, stateDir, specPath } = await fixture(t, submitted);
  const result = await generatePackage({
    stateDir, specPath, runnerPath: join(root, "unused-check"),
    builder: { plan() { assert.fail("The builder started despite the contradiction."); } },
  });
  assert.equal(result.status, "needs-clarification", result.message);
  assert.equal(result.stage, "verification-planning");
  assert.equal(result.scenario, "Ties within a family sort by ink name");
  assert.deepEqual((await readdir(buildDirectory(stateDir, result.buildId))).sort(), ["build.json", "spec.md"]);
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
      const response = { status: "corrected" };
      const result = await generatePackage({
        stateDir, specPath, builder, verificationPlanner: { plan(input) {
          requests.push(input);
          return input.correction ? response : outcome;
        } },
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
        const diagnostics = result.diagnostics.map(issue => ({ ...issue, scenarioId: "S2", scenario: "View a saved part" }));
        assert.deepEqual(requests[1].correction, { mode: "scoped", diagnostics,
          targets: { checks: [{ scenario: "S2", entries: outcome.checks.slice(1) }] } });
        assert.deepEqual((await readdir(evidenceDir)).sort(), [
          "correction-2.json", "correction-request-2.json", "rejected-1.json", "rejected-2.json",
        ]);
        for (const number of [1, 2]) {
          const path = join(evidenceDir, `rejected-${number}.json`);
          assert.deepEqual(JSON.parse(await readFile(path)), { previousDraft: outcome, diagnostics });
          assert.equal((await stat(path)).mode & 0o777, 0o600);
        }
        const evidencePath = join(evidenceDir, "correction-2.json");
        assert.deepEqual(JSON.parse(await readFile(evidencePath)), { mode: "scoped", response });
        assert.equal((await stat(evidencePath)).mode & 0o777, 0o600);
        const requestPath = join(evidenceDir, "correction-request-2.json");
        assert.deepEqual(JSON.parse(await readFile(requestPath)), requests[1]);
        assert.equal((await stat(requestPath)).mode & 0o777, 0o600);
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
      if (rejectFirst) assert.deepEqual((await readdir(path)).sort(), ["correction-request-2.json", "rejected-1.json"]);
      else await assert.rejects(access(path), { code: "ENOENT" });
    });
  }
});

test("a malformed check is corrected in place and valid siblings stay in order", async t => {
  const { root } = await fixture(t);
  const broken = { ...saved, steps: [...save, { ...stock, rows: "M6 nut, 3" }] };
  const sibling = { ...saved, steps: [...save, { ...stock, rows: [["M6 nut", "3"]], name: "Existing stock" }] };
  const initial = { status: "planned", checks: [empty, broken, sibling] };
  const repair = corrected("checks", saved);
  let firstElapsed;
  const result = await deriveVerification({ buildDir: root, planner: { async plan(input, { elapsedMs }) {
    if (!input.correction) {
      firstElapsed = elapsedMs;
      await delay(20);
      return initial;
    }
    assert.ok(elapsedMs - firstElapsed >= 15);
    assert.equal(input.spec, undefined);
    assert.deepEqual(input.scenarios.map(item => item.id), ["S2"]);
    assert.deepEqual(input.correction.targets, { checks: [{ scenario: "S2", entries: [broken] }] });
    assert.match(input.correction.diagnostics[0].message, /checks\.1\.steps\.4\.rows/);
    assert.doesNotMatch(JSON.stringify(input), /Existing stock|No parts|Empty stock counts/);
    return repair;
  } } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases.map(item => item.steps), [empty.steps, saved.steps, sibling.steps]);
  assert.deepEqual(JSON.parse(await readFile(join(root, "verification-planning", "correction-2.json"))), {
    mode: "scoped", response: repair,
  });
});

test("one scoped response can fix an invalid case and add missing coverage", async t => {
  const { root } = await fixture(t);
  const partial = { ...empty, steps: [empty.steps[0]] };
  const result = await deriveVerification({ buildDir: root, planner: { plan({ correction }) {
    if (!correction) return { status: "planned", checks: [partial] };
    assert.deepEqual(correction.targets, { checks: [
      { scenario: "S1", entries: [partial] }, { scenario: "S2", entries: [] },
    ] });
    assert.deepEqual(correction.diagnostics.map(issue => [issue.code, issue.scenarioId]), [
      ["invalid-scenario-check", "S1"], ["missing-scenario-coverage", "S1"], ["missing-scenario-coverage", "S2"],
    ]);
    return { status: "corrected", checks: [corrected("checks", empty).checks[0], corrected("checks", saved).checks[0]] };
  } } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases.map(item => item.steps), [empty.steps, saved.steps]);
});

test("a scoped correction permits one attempt and validates the complete result", async t => {
  for (const [response, diagnostic] of [
    [corrected("checks", empty), "outside-correction-scope"],
    [corrected("transitions", savedTransition), "outside-correction-scope"],
    [{ status: "corrected", checks: [{ scenario: "S2", entries: [{ steps: [stock] }] }] }, "invalid-scenario-check"],
    [{ status: "needs-clarification", scenario: "S1", question: "What's the stockroom?" }, "outside-correction-scope"],
  ]) {
    const { root } = await fixture(t);
    let attempts = 0;
    const result = await deriveVerification({ buildDir: root, planner: { plan({ correction }) {
      attempts += 1;
      assert.ok(attempts <= 2);
      return correction ? response : { status: "planned", checks: [empty] };
    } } });
    assert.equal(attempts, 2);
    assert.equal(result.status, "failed");
    assert.equal(result.diagnostics[0].code, diagnostic);
    await assert.rejects(access(join(root, "checks.json")), { code: "ENOENT" });
  }

  const { root } = await fixture(t);
  const result = await deriveVerification({ buildDir: root, planner: { plan({ correction }) {
    return correction ? { status: "needs-clarification", scenario: "S2", question: "Which bin should be used?" }
      : { status: "planned", checks: [empty] };
  } } });
  assert.deepEqual(result, { status: "needs-clarification", scenario: "View a saved part", question: "Which bin should be used?" });
  await assert.rejects(access(join(root, "checks.json")), { code: "ENOENT" });
});

test("a malformed top-level draft uses the one available retry for a complete replacement", async t => {
  const { root } = await fixture(t);
  const malformed = { status: "planned", steps: [empty, saved] };
  let attempts = 0;
  const result = await deriveVerification({ buildDir: root, planner: { plan(input) {
    attempts += 1;
    if (attempts === 1) return malformed;
    assert.equal(attempts, 2);
    assert.equal(input.correction.mode, "replacement");
    assert.deepEqual(input.correction.previousDraft, malformed);
    assert.equal(input.spec, spec);
    assert.deepEqual(input.scenarios.map(item => item.id), ["S1", "S2"]);
    return plan;
  } } });
  assert.equal(attempts, 2);
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases.map(item => item.steps), [empty.steps, saved.steps]);
});

const deleteLabelSpec = `# Saved swatch display

## Purpose

Browse and remove saved swatches.

## Requirements

### Requirement: Polished page presentation
The page SHALL present a balanced, readable layout: a centered column with comfortable spacing, each row showing a small color chip in the record's family color beside the ink name, and consistently styled add-form and sort controls. Every delete control SHALL display the visible word \`Delete\` as its label — never a decorative glyph, pseudo-element character, or placeholder text.

#### Scenario: Delete controls show a clear label
- **GIVEN** the page shows a row for a saved swatch
- **WHEN** the user views that row's delete control
- **THEN** the control displays the visible text \`Delete\`
- **AND** no control or row on the page renders placeholder text or garbled glyph characters
`;

test("browser outcomes distinguish an empty listing from a negative statement about row contents", () => {
  const [archived] = extractScenarios(deleteLabelSpec);
  assert.ok(!browserOutcomes(archived).some(({ description }) => /exactly 0 data rows/.test(description)));
  const observe = outcome => browserOutcomes({
    requirement: "View the browser listing", name: "Browse the results",
    body: `- **WHEN** the user opens the browser page\n- **THEN** ${outcome}`,
  });
  for (const outcome of [
    "no row on the page renders placeholder text",
    "no data rows render placeholder text",
    "the page shows no rows with placeholder text",
    "the page shows no placeholder rows",
    "the page shows no row count",
    "no rows are deleted",
    "the page shows at most two rows",
    "the page shows the message `No rows`",
    "the page shows a message about an empty table",
    "the page shows a message saying there are no rows",
    "the browser reports whether the table is empty",
    "the page does not show an empty table",
  ]) {
    assert.deepEqual(observe(outcome), [], outcome);
  }
  const emptyTable = { action: "assert-table", rows: [], comparison: "equals" };
  for (const outcome of [
    "the page shows no data rows",
    "no rows are displayed",
    "no body rows are present in the table",
    "there are no rows on the page",
    "the table has 0 rows",
    "the history shows either the table with zero body rows or a visible message",
    "the page renders an empty listing",
    "the table is empty",
  ]) {
    const [observation] = observe(outcome);
    assert.match(observation?.description ?? "", /exactly 0 data rows/, outcome);
    assert.equal(observation.covered([emptyTable]), true, outcome);
    assert.equal(observation.covered([stock]), false, outcome);
  }
});

test("a saved-row label check freezes without an invented empty table assertion", async t => {
  const { root } = await fixture(t, deleteLabelSpec);
  const steps = [
    { action: "open", path: "/" },
    { action: "fill", label: "Ink name", value: "Aurora Black" },
    { action: "fill", label: "Color family", value: "black" },
    { action: "click", role: "button", name: "Add swatch" },
    { action: "assert-table", comparison: "equals", cellComparison: "contains", rows: [["Aurora Black"]] },
    { action: "assert-visible", text: "Delete" },
  ];
  const result = await deriveVerification({ buildDir: root, planner: {
    plan({ spec: submitted, scenarios, correction }) {
      assert.equal(submitted, deleteLabelSpec);
      assert.equal(scenarios[0].name, "Delete controls show a clear label");
      assert.doesNotMatch((scenarios[0].browserObservations ?? []).join("\n"), /exactly 0 data rows/);
      assert.equal(correction, undefined);
      return { status: "planned", checks: [{ scenario: "S1", steps }] };
    },
  } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases[0].steps, steps);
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
        if (retry) return { status: "corrected" };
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
      planner: { plan: ({ correction }) => correction ? { status: "corrected" } : ({ status: "planned", checks: [empty, {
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

test("the Mastra verifier reports a truncated HTTP 200 response without exposing its contents", async () => {
  const planner = createMastraVerificationPlanner({
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "truncated-fixture" },
    fetch() {
      return Response.json({
        id: "truncated-plan", model: "truncated-fixture", created: 1,
        choices: [{ index: 0, finish_reason: "length", message: { role: "assistant", content: '{"test":"output canary' } }],
      });
    },
  });
  await assert.rejects(planner.plan({ spec, scenarios: extractScenarios(spec) }), {
    message: "The verification planner reached the output limit. Return a complete plan within the output token budget.",
    diagnostic: {
      stage: "verification-planning", code: "verification-response-incomplete",
      message: "The verification planner reached the output limit. Return a complete plan within the output token budget.",
    },
  });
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
  await assert.rejects(makePlanner(100).plan(input), /model request exceeded its deadline/);
  const correction = { mode: "scoped", targets: { checks: [{ scenario: "S2", entries: [] }] }, diagnostics: [] };
  await assert.rejects(planner.plan({ ...input, correction }, { elapsedMs: planningBudget - 100 }), /model request exceeded its deadline/);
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
  await assert.rejects(planner.plan(input), /transitions: Use the expected array type/);
  output = { status: "needs-clarification", scenario: "S2", question: "Which bin is used?" };
  assert.deepEqual(await planner.plan(input), output);

  const scoped = { ...input, correction: { mode: "scoped", diagnostics: [], targets: {
    checks: [{ scenario: "S1", entries: [] }],
  } } };
  output = corrected("checks", empty);
  assert.deepEqual(await planner.plan(scoped), output);
  const scopedPrompt = request.messages.map(message => message.content).join("\n");
  assert.match(scopedPrompt, /"const":\s*"corrected"/);
  assert.doesNotMatch(scopedPrompt, /"(?:baseSteps|candidateSteps|baseChanges|baseChecks|transitions)":/);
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
    planner: { plan: ({ correction }) => correction ? { status: "corrected" } : ({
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
      assert.deepEqual(input.base.scenarios.map(item => item.id), ["B1"]);
      if (input.correction) {
        assert.deepEqual(input.scenarios.map(item => item.id), ["S1"]);
        assert.deepEqual(input.base.coverage, { B1: { status: "needs-check" } });
        assert.equal(input.correction.diagnostics[0].code, "missing-base-scenario-coverage");
        assert.equal(input.correction.diagnostics[0].scenarioId, "B1");
        return corrected("baseChecks", { ...empty, scenario: "B1" });
      }
      assert.deepEqual(input.scenarios.map(item => item.id), ["S1", "S2"]);
      assert.deepEqual(input.base.coverage, { B1: { status: "needs-check" },
        B2: { status: "needs-check", currentScenario: "S2" } });
      return { status: "planned", checks: [empty], transitions: [savedTransition] };
    } },
  });
  assert.deepEqual(result.checks.coverage.map(item => [item.scenarioId, item.phase]), [
    ["S1", "candidate"], ["B1", "retained"], ["S2", "transition"],
  ]);
});

test("a scoped correction can replace an earlier expectation using the revised scenario", async t => {
  const changed = spec.replace('the browser shows the text "No parts"', 'the browser shows the text "Nothing stocked"');
  const { root } = await fixture(t, changed);
  const newEmpty = { ...empty, steps: [empty.steps[0], { action: "assert-visible", text: "Nothing stocked" }] };
  const initial = { status: "planned", checks: [newEmpty], transitions: [savedTransition] };
  const result = await deriveVerification({ buildDir: root,
    base: { revisionId: "legacy-script", spec: Buffer.from(spec) }, planner: { plan(input) {
      if (!input.correction) return initial;
      assert.deepEqual(input.correction.targets, {
        baseChecks: [{ scenario: "B1", entries: [] }], baseChanges: [{ scenario: "B1", entries: [] }],
      });
      assert.ok(input.scenarios.some(item => item.id === "S1" && item.body.includes("Nothing stocked")));
      return { status: "corrected", baseChanges: [{ scenario: "B1", entries: [
        { scenario: "S1", reason: "The revised empty inventory uses different text." },
      ] }] };
    } } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.changes.map(item => [item.baseScenario.id, item.scenario.id]), [["B1", "S1"]]);
  assert.deepEqual(frozen.cases[0].steps, newEmpty.steps);
  assert.deepEqual(frozen.cases[1].baseSteps, savedTransition.baseSteps);
  assert.deepEqual(frozen.cases[1].candidateSteps, savedTransition.candidateSteps);
});

test("an earlier expectation without a trustworthy current anchor uses a complete replacement", async t => {
  const revised = spec.replace("View stock counts", "Check inventory").replace("Empty stock counts", "Vacant bin")
    .replace('the browser shows the text "No parts"', 'the browser shows the text "Nothing stocked"');
  const { root } = await fixture(t, revised);
  const newEmpty = { ...empty, steps: [empty.steps[0], { action: "assert-visible", text: "Nothing stocked" }] };
  const initial = { status: "planned", checks: [newEmpty], transitions: [savedTransition] };
  const result = await deriveVerification({ buildDir: root,
    base: { revisionId: "legacy-script", spec: Buffer.from(spec) }, planner: { plan({ scenarios, correction }) {
      if (!correction) return initial;
      assert.equal(correction.mode, "replacement");
      assert.deepEqual(correction.previousDraft, initial);
      assert.deepEqual(scenarios.map(item => item.id), ["S1", "S2"]);
      return { ...initial, baseChanges: [{ baseScenario: "B1", scenario: "S1", reason: "The empty text changed." }],
        baseChecks: [{ ...saved, scenario: "B2" }] };
    } } });
  assert.equal(result.status, "planned", result.message);
});

test("a scoped transition correction keeps the retained cases and still requires a base write", async t => {
  const base = await legacyRevision(t, spec, plan.checks);
  const { root } = await fixture(t);
  const broken = { ...savedTransition, baseSteps: [empty.steps[0]] };
  const result = await deriveVerification({ buildDir: root, base, planner: { plan({ scenarios, correction }) {
    if (!correction) return { status: "planned", checks: [], transitions: [broken] };
    assert.deepEqual(scenarios.map(item => item.id), ["S2"]);
    assert.deepEqual(correction.targets, { transitions: [{ scenario: "S2", entries: [broken] }] });
    assert.match(correction.diagnostics[0].message, /a transition must write data through the base package/);
    return corrected("transitions", savedTransition);
  } } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases.slice(0, 2).map(item => item.steps), [empty.steps, saved.steps]);
  assert.deepEqual(frozen.cases[2].baseSteps, savedTransition.baseSteps);
  assert.deepEqual(frozen.cases[2].candidateSteps, savedTransition.candidateSteps);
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
        assert.equal(input.correction.mode, "replacement");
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
      planner: { plan: ({ correction }) => correction?.mode === "scoped" ? { status: "corrected" }
        : ({ status: "planned", checks: [], transitions }) } });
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

const mutationSpec = `# Entry removal

## Purpose

Control which duplicate entries remain in a saved collection.

## Requirements

### Requirement: Delete one entry by stable ID

The app SHALL offer an MCP operation removeEntry(id) that removes the record with that stable ID and preserves the other records.

#### Scenario: Remove one duplicate
- **GIVEN** two records named \`Grey\` with distinct IDs
- **WHEN** the agent calls \`removeEntry\` with the first entry's ID
- **THEN** \`listEntries\` returns exactly one \`Grey\` record
`;

const seedEntry = saveAs => ({
  action: "call", operation: "addEntry", effect: "write", arguments: { name: "Grey" }, saveAs,
});
const readEntries = saveAs => ({
  action: "call", operation: "listEntries", effect: "read", arguments: {}, saveAs,
});
const removeEntry = {
  action: "call", operation: "removeEntry", effect: "write", arguments: {},
  fromResults: [{ argument: "id", result: "first", path: ["id"] }],
};
const postRemoval = {
  action: "assert-result", result: "after", path: ["items", 0, "name"], comparison: "equals", expected: "Grey",
};
const weakDeletion = { scenario: "S1", steps: [
  seedEntry("first"), seedEntry("second"), readEntries("before"), removeEntry, readEntries("after"), postRemoval,
] };
const exactCount = { action: "assert-count", result: "after", path: ["items"], expected: 1 };
const exactRemoval = {
  action: "assert-collection-change", before: "before", after: "after", path: ["items"], identity: ["id"],
  removed: 1, target: { result: "first", path: ["id"] },
};
const correctDeletion = { scenario: "S1", steps: [...weakDeletion.steps, exactCount, exactRemoval] };

test("exact removal coverage survives the normal plan correction and freezes before the builder", async t => {
  const { stateDir, specPath } = await fixture(t, mutationSpec);
  let planningCalls = 0, builderCalls = 0;
  const result = await generatePackage({
    stateDir, specPath,
    verificationPlanner: { plan(input) {
      planningCalls += 1;
      assert.match(input.scenarios[0].mutationObservations[0], /exactly 1/);
      assert.match(input.scenarios[0].mutationObservations[1], /supplied stable ID/);
      if (!input.correction) return { status: "planned", checks: [weakDeletion] };
      assert.equal(input.correction.mode, "scoped");
      assert.deepEqual(input.correction.diagnostics.map(({ code, scenarioId }) => [code, scenarioId]),
        [["missing-mutation-assertion", "S1"], ["missing-mutation-assertion", "S1"]]);
      return corrected("checks", correctDeletion);
    } },
    builder: { identity: { provider: "scripted", model: "mutation-checks" }, async plan({ workspace }) {
      builderCalls += 1;
      const buildDir = join(workspace.sourceDir, "..", "..");
      const record = JSON.parse(await readFile(join(buildDir, "build.json")));
      const { version, cases } = await readFrozenChecks(buildDir, record.checks);
      assert.equal(version, 1);
      assert.deepEqual(cases[0].steps, correctDeletion.steps);
      return { question: "Is undo needed?" };
    } },
  });
  assert.equal(result.status, "needs-clarification", result.message);
  assert.equal(planningCalls, 2);
  assert.equal(builderCalls, 1);
});

test("exact mutation checks reject counts from writes, mismatched identities, and observations split across cases", async t => {
  const [first, second, before, remove, after] = weakDeletion.steps;
  const variants = [
    [correctDeletion.steps.filter(step => step !== exactCount), /exactly 1/],
    [[...weakDeletion.steps, exactCount, { ...exactRemoval, target: { result: "second", path: ["id"] } }], /supplied stable ID/],
    [[first, second, before, { ...remove, saveAs: "write" }, after, { ...exactCount, result: "write" }], /exact count assertion needs a successful read/],
    [[first, second, before, remove, { ...after, arguments: { filter: "one" } }, exactCount, exactRemoval], /observations of the same collection/],
    [[first, second, {...before, saveAs: "after" }, exactCount], /supplied stable ID/],
  ];
  for (const [steps, diagnostic] of variants) {
    await t.test(String(diagnostic), async t => {
      const { root } = await fixture(t, mutationSpec);
      const result = await deriveVerification({ buildDir: root, planner: {
        plan: ({ correction }) => correction ? { status: "corrected" }
          : { status: "planned", checks: [{ scenario: "S1", steps }] },
      } });
      assert.equal(result.status, "failed");
      assert.match(result.message, diagnostic);
      await assert.rejects(access(join(root, "checks.json")), { code: "ENOENT" });
    });
  }
  const { root } = await fixture(t, mutationSpec);
  const result = await deriveVerification({ buildDir: root, planner: {
    plan: ({ correction }) => correction ? { status: "corrected" } : { status: "planned", checks: [
      { scenario: "S1", steps: [first, second, before, { ...exactCount, result: "before", expected: 2 }] },
      { scenario: "S1", steps: [after, exactCount, postRemoval] },
    ] },
  } });
  assert.equal(result.status, "failed");
  assert.match(result.message, /supplied stable ID/);
});

test("a revision supplements a positional version 1 check and keeps the original check replayable", async t => {
  const legacy = await legacyRevision(t, mutationSpec, [weakDeletion]);
  const { root } = await fixture(t, mutationSpec);
  const result = await deriveVerification({ buildDir: root, base: legacy, planner: {
    plan(input) {
      assert.deepEqual(input.coverage, { S1: "needs-check" });
      assert.equal(input.scenarios[0].mutationObservations.length, 2);
      return {
        status: "planned", checks: [correctDeletion],
        transitions: [{ scenario: "S1", baseSteps: correctDeletion.steps.slice(0, 2),
          candidateSteps: correctDeletion.steps.slice(2) }],
      };
    },
  } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases.map(item => item.steps ?? item.candidateSteps),
    [correctDeletion.steps, weakDeletion.steps, correctDeletion.steps.slice(2)]);
});

test("whole-collection equality supplies an exact post-deletion count from the compared read", async t => {
  const { root } = await fixture(t, mutationSpec);
  const equality = { action: "assert-result", result: "after", path: ["items"], comparison: "equals",
    expected: [{ id: "stable-second-id", name: "Grey" }] };
  const result = await deriveVerification({ buildDir: root, planner: {
    plan: () => ({ status: "planned", checks: [{ scenario: "S1",
      steps: [...weakDeletion.steps, equality, exactRemoval] }] }),
  } });
  assert.equal(result.status, "planned", result.message);
});

const browserConfirmationSpec = `# Browser deletion

## Purpose

Remove a row with a browser confirmation.

## Requirements

### Requirement: Confirm deletion

The page SHALL require confirmation before removing the record.

#### Scenario: Delete one row
- **GIVEN** the page lists one saved row
- **WHEN** the user activates the row's Delete button and confirms
- **THEN** the row disappears
`;

const confirmation = { action: "begin-confirmation", name: "Delete" };
const respond = response => ({ action: "respond-confirmation", response });
const snapshot = (saveAs, path) => ({ action: "snapshot-table", name: "Entries", saveAs, ...(path && { path }) });
const change = (after, removed) => ({ action: "assert-collection-change", before: "original", after, removed });
const confirmationSteps = [
  { action: "open", path: "/" }, snapshot("original"), confirmation, snapshot("pending", "/"), change("pending", 0),
  respond("dismiss"), snapshot("cancelled"), change("cancelled", 0), confirmation, respond("accept"),
  snapshot("confirmed"), change("confirmed", 1),
];

test("a browser confirmation check must exercise cancellation and read the original listing", async t => {
  for (const [steps, expected] of [
    [confirmationSteps, undefined],
    [confirmationSteps.filter(step => step !== confirmationSteps[4]), /unchanged state while awaiting confirmation/],
    [confirmationSteps.filter(step => step !== confirmationSteps[7]), /after dismissal/],
    [confirmationSteps.map(step => step.saveAs === "pending" ? { ...step, path: "/other" } : step), /same collection/],
    [confirmationSteps.map(step => step.saveAs === "pending" ? { ...step, path: undefined } : step), /separate snapshot-table path/],
    [confirmationSteps.slice(0, 8), /after acceptance/],
    [confirmationSteps.map(step => step.saveAs === "confirmed" ? { ...step, path: "/" } : step), /original page/],
  ]) {
    await t.test(expected ? String(expected) : "complete ordered actions", async t => {
      const { root } = await fixture(t, browserConfirmationSpec);
      const result = await deriveVerification({ buildDir: root, planner: {
        plan: ({ correction }) => correction ? { status: "corrected" } : { status: "planned", checks: [{ scenario: "S1", steps }] },
      } });
      assert.equal(result.status, expected ? "failed" : "planned", result.message);
      if (expected) assert.match(result.message, expected);
    });
  }
});

test("a browser-only deletion without confirmation still requires independent snapshots", async t => {
  const submitted = browserConfirmationSpec
    .replace("The page SHALL require confirmation before removing the record.", "The page SHALL let users delete selected rows.")
    .replace("the page lists one saved row", "the page lists two saved rows")
    .replace("and confirms", "to remove it")
    .replace("the row disappears", "the page removes exactly one row and keeps the other row");
  const active = confirmationSteps[0];
  const remove = { action: "click", name: "Delete", role: "button", row: { table: "Entries", index: 0 } };
  const weak = [active, remove, { action: "assert-table", name: "Entries", comparison: "equals", rows: [["Green"]] }];
  const strong = [active, snapshot("original"), remove, { ...snapshot("after"), expectedCount: 1 }, change("after", 1)];
  const { root } = await fixture(t, submitted);
  const result = await deriveVerification({ buildDir: root, planner: { plan({ correction }) {
    if (!correction) return { status: "planned", checks: [{ scenario: "S1", steps: weak }] };
    assert.match(correction.diagnostics[0].message, /save the visible collection before and after/);
    return corrected("checks", { scenario: "S1", steps: [...strong, weak.at(-1)] });
  } } });
  assert.equal(result.status, "planned", result.message);
});

const twoSurfaceConfirmation = browserConfirmationSpec.replace("the row disappears",
  "the row disappears and `listEntries` no longer returns that record");
const labelOnly = `#### Scenario: Delete controls show a clear label
- **GIVEN** the page lists one saved row
- **WHEN** the user views that row's delete control
- **THEN** the control displays the visible text \`Delete\`
`;
const archivedStyleConfirmation = [
  seedEntry("seed"), { action: "open", path: "/" },
  { action: "snapshot-table", path: "/", saveAs: "before", expectedCount: 1 },
  { ...confirmation, role: "button" },
  { action: "snapshot-table", path: "/", saveAs: "pending", expectedCount: 1 },
  respond("dismiss"),
  { action: "snapshot-table", path: "/", saveAs: "afterDismiss", expectedCount: 1 },
  { action: "assert-collection-change", before: "before", after: "pending", removed: 0 },
  { action: "assert-collection-change", before: "before", after: "afterDismiss", removed: 0 },
  { ...confirmation, role: "button" }, respond("accept"),
  { action: "snapshot-table", path: "/", saveAs: "afterAccept", allowMissing: true, expectedCount: 0 },
  { action: "assert-collection-change", before: "before", after: "afterAccept", removed: 1 },
  readEntries("listed"), { action: "assert-count", result: "listed", path: ["items"], expected: 0 },
];

test("the confirmation example corrects an archived-style carried check without replacing other checks", async t => {
  const archive = await legacyRevision(t, twoSurfaceConfirmation, [{ scenario: "S1", steps: archivedStyleConfirmation }]);
  const revised = twoSurfaceConfirmation.split("#### Scenario:")[0] + labelOnly;
  const { root } = await fixture(t, revised);
  const labelSteps = [{ action: "open", path: "/" }, { action: "assert-visible", text: "Delete" }];
  const upgrade = { scenario: "S1", baseSteps: [seedEntry("seed")], candidateSteps: labelSteps };
  const earlierCheck = { scenario: "B1", steps: archivedStyleConfirmation };
  let firstExample, fixedSteps;
  const result = await deriveVerification({ buildDir: root, base: archive, planner: { plan(input) {
    assert.equal(input.scenarios[0].confirmationExample, undefined);
    const { confirmationExample } = input.base.scenarios[0];
    if (!input.correction) {
      firstExample = confirmationExample;
      return { status: "planned", checks: [], transitions: [upgrade], baseChecks: [earlierCheck] };
    }
    assert.equal(input.correction.mode, "scoped");
    assert.deepEqual(input.correction.targets, { baseChecks: [{ scenario: "B1", entries: [earlierCheck] }],
      baseChanges: [{ scenario: "B1", entries: [] }] });
    assert.deepEqual(input.correction.diagnostics.map(({ code, scenarioId }) => [code, scenarioId]),
      [["missing-mutation-assertion", "B1"]]);
    assert.deepEqual(confirmationExample, firstExample.map(step => step.saveAs === "browserAccepted"
      ? { ...step, allowMissing: true } : step));
    assert.deepEqual(confirmationExample.filter(step => step.action === "call").map(step => [step.operation, step.saveAs]), [
      ["listEntries", "mcpBefore"], ["listEntries", "mcpPending"], ["listEntries", "mcpCancelled"], ["listEntries", "mcpAccepted"],
    ]);
    fixedSteps = [archivedStyleConfirmation[0], ...confirmationExample];
    return corrected("baseChecks", { scenario: "B1", steps: fixedSteps });
  } } });
  assert.equal(result.status, "planned", result.message);
  const frozen = await readFrozenChecks(root, result.checks);
  assert.deepEqual(frozen.cases.map(item => item.steps ?? item.candidateSteps),
    [fixedSteps, archivedStyleConfirmation, labelSteps]);
});

test("the first-build example requires the MCP observations from both negative phases", async t => {
  for (const missing of [undefined, "mcpPending", "mcpCancelled"]) {
    await t.test(missing ?? "complete", async t => {
      const { root } = await fixture(t, twoSurfaceConfirmation);
      const result = await deriveVerification({ buildDir: root, planner: { plan({ scenarios, correction }) {
        if (correction) return { status: "corrected" };
        const steps = scenarios[0].confirmationExample.filter(step => !(missing && step.after === missing));
        return { status: "planned", checks: [{ scenario: "S1", steps: [seedEntry("seed"), ...steps] }] };
      } } });
      assert.equal(result.status, missing ? "failed" : "planned", result.message);
      if (missing) assert.match(result.message, /repeat the same observations through listEntries/);
    });
  }
});

test("a cancellation-only scenario preserves both collections without accepting the dialog", async t => {
  const cancelled = twoSurfaceConfirmation
    .replace("Delete one row", "Cancel deletion of one row")
    .replace("and confirms", "then dismisses the confirmation without accepting")
    .replace("the row disappears and `listEntries` no longer returns that record",
      "no record is removed and `listEntries` still returns the original record");
  const { root } = await fixture(t, cancelled);
  const result = await deriveVerification({ buildDir: root, planner: { plan({ scenarios }) {
    const steps = scenarios[0].confirmationExample;
    assert.deepEqual(steps.filter(step => step.action === "respond-confirmation").map(step => step.response), ["dismiss"]);
    assert.deepEqual(steps.filter(step => step.action === "call").map(step => step.saveAs),
      ["mcpBefore", "mcpPending", "mcpCancelled"]);
    return { status: "planned", checks: [{ scenario: "S1", steps: [seedEntry("seed"), ...steps] }] };
  } } });
  assert.equal(result.status, "planned", result.message);
});
