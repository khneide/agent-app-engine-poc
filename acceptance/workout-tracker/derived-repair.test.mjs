import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildDirectory, inspectBuild, resolveRevision } from "../../engine/build.mjs";
import { revisePackage } from "../../engine/generate.mjs";
import { digestPackage } from "../../engine/package.mjs";
import { localPort, withDeployment } from "./engine-fixture.mjs";
import { addWorkoutBreakdown, generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";
import { addGatewayFixture, workoutMcpPath } from "./service-operation-fixture.mjs";
import { expectHistory, expectMcpTotal, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

const persistenceScenario = "An acknowledged set remains after restart";
const freshScenario = "Count working sets logged through the updated app";
const upgradeScenario = "Count working sets logged under the base revision";
const spec = `# Workout Persistence Specification

## Purpose

Save workout sets through the browser and review their history and total after restarting.

## Requirements

### Requirement: Keep logged sets between starts
The app SHALL keep the sets saved through the browser and expose the total of working sets through the MCP read operation weeklyTotals.

#### Scenario: ${persistenceScenario}
- **GIVEN** the week of 2026-11-30 has no logged sets
- **WHEN** a user logs 8 squat repetitions as a warm-up on 2026-12-01 and 5 bench press repetitions as a working set on 2026-12-02
- **THEN** the browser confirms one working set
- **AND** after restart, history includes the warm-up and weeklyTotals for 2026-11-30 returns workingSets equal to 1
- **AND** history shows the working set exactly once
`;

const revisedSpec = `${spec}
### Requirement: Report working sets by exercise
The app SHALL also report a workingSetsByExercise object in weeklyTotals. Count existing and newly logged working sets and exclude warm-ups.

#### Scenario: ${freshScenario}
- **GIVEN** a fresh installation of the updated app
- **WHEN** a user logs 8 squat repetitions as a warm-up on 2026-12-01 and 5 bench press repetitions as a working set on 2026-12-02 in the browser
- **THEN** weeklyTotals for 2026-11-30 returns workingSetsByExercise equal to {"bench press": 1}

#### Scenario: ${upgradeScenario}
- **GIVEN** the user logged 8 squat repetitions as a warm-up on 2026-12-01 and 5 bench press repetitions as a working set on 2026-12-02 in the browser of the base revision
- **WHEN** the updated app starts with that data
- **THEN** weeklyTotals for 2026-11-30 returns workingSetsByExercise equal to {"bench press": 1}
`;

const warmup = ["2026-12-01", "squat", "8", "warm-up", "—"];
const working = ["2026-12-02", "bench press", "5", "working", "—"];
const openWeek = { action: "open", path: `/?weekStarting=${week}` };
const readTotal = { action: "call", operation: "weeklyTotals", effect: "read", arguments: { weekStarting: week } };
const workingTotal = { action: "assert-text", role: "status", name: "Working sets", comparison: "equals", expected: "1" };
const noSets = { action: "assert-visible", text: "No sets logged this week." };
const breakdown = { "bench press": 1 };

function history(rows, comparison = "equals") {
  return { action: "assert-table", name: "Set history", rows, comparison };
}

function logSet([date, exercise, repetitions, setType]) {
  return [
    { action: "fill", label: "Date", value: date },
    { action: "fill", label: "Exercise", value: exercise },
    { action: "fill", label: "Repetitions", value: repetitions },
    { action: "select", label: "Set type", option: setType === "working" ? "Working" : "Warm-up" },
    { action: "click", role: "button", name: "Log set" },
  ];
}

const seed = [openWeek, noSets, ...logSet(warmup), history([warmup]), ...logSet(working), workingTotal];
const originalCheck = { scenario: "S1", steps: [
  ...seed, { action: "restart" }, openWeek, history([warmup], "contains"), readTotal,
  { action: "assert-result", path: ["workingSets"], comparison: "equals", expected: 1 },
  history([working, warmup]),
] };
const observeBreakdown = [readTotal,
  { action: "assert-result", path: ["workingSetsByExercise"], comparison: "equals", expected: breakdown }];

const resetHook = "pb_hooks/discard-working-sets.pb.js";
const baseBuilder = {
  identity: { provider: "scripted", model: "workout" },
  plan: () => ({ design: "Keep workout sets in PocketBase.", tasks: ["Implement workout history and totals."] }),
  implement: ({ workspace }) => writeWorkoutSource(workspace),
};

test("derived checks reject a lost acknowledged write and repeat unchanged after repair", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const { root, stateDir, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, spec);
  let planningCalls = 0;
  let frozenBytes, receivedFailure;
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 1,
    verificationPlanner: {
      plan(input) {
        planningCalls += 1;
        assert.equal(input.spec, spec);
        assert.equal(input.scenarios[0].name, persistenceScenario);
        return { status: "planned", checks: [originalCheck] };
      },
    },
    builder: {
      ...baseBuilder,
      async implement({ workspace }) {
        await writeWorkoutSource(workspace);
        await workspace.writeSource(resetHook, `$app.onServe().bindFunc(event => {
          const sets = event.app.findRecordsByFilter("workout_sets", 'set_type = "working"');
          for (const set of sets) event.app.delete(set);
          return event.next();
        });\n`);
      },
      async repair({ workspace, failure }) {
        receivedFailure = failure;
        await assert.rejects(workspace.readInput("checks.json"), /not a declared builder input/);
        const buildDir = join(workspace.sourceDir, "..", "..");
        frozenBytes = await readFile(join(buildDir, "checks.json"));
        const pending = JSON.parse(await readFile(join(buildDir, "build.json"), "utf8"));
        await assert.rejects(resolveRevision(stateDir, `rev-${pending.buildId}`), /Unknown or unpublished revision/);
        await workspace.deleteSource(resetHook);
      },
    },
  });
  assert.equal(result.status, "passed", result.message ?? result.verification?.stderr);
  assert.equal(planningCalls, 1);
  assert.equal(result.packageAttempt, 2);
  assert.equal(result.attempts.length, 2);
  const [first, repaired] = result.attempts;
  assert.equal(first.status, "failed");
  assert.equal(first.infrastructure, false);
  assert.equal(receivedFailure.attempt, first.number);
  assert.deepEqual(receivedFailure.verification, first.verification);
  assert.match(first.verification.stderr, /FAIL An acknowledged set remains after restart .*Expected 1, observed 0/);
  const [failure] = first.verification.scenarios;
  assert.equal(failure.scenario, persistenceScenario);
  assert.deepEqual(failure.steps.filter(step => step.action === "assert-text").map(step => step.observed), ["1"]);
  assert.equal(failure.steps.find(step => step.action === "restart").status, "passed");
  assert.equal(failure.steps.at(-2).action, "call");
  assert.deepEqual(failure.steps.at(-1), {
    phase: "candidate", action: "assert-result", target: ["workingSets"],
    expected: 1, observed: 0, comparison: "equals", status: "failed",
    source: {
      operation: "weeklyTotals", callStep: failure.steps.length - 1,
      container: { path: [], preview: "{ workingSets: 0 }" },
    },
  });
  assert.deepEqual(failure.steps.filter(step => step.action === "assert-table").at(-1).observed, [warmup]);

  const buildDir = buildDirectory(stateDir, result.buildId);
  assert.deepEqual(await readFile(join(buildDir, result.checks.path)), frozenBytes);
  assert.equal(first.verification.checkDigest, result.checks.digest);
  assert.equal(repaired.verification.checkDigest, result.checks.digest);
  const [passing] = repaired.verification.scenarios;
  assert.equal(passing.steps.find(step => step.action === "assert-visible").status, "passed",
    "the warm-up that survived the failed attempt must not carry into the repaired attempt");
  assert.deepEqual(passing.steps.at(-1).observed, [working, warmup]);
  assert.equal(passing.status, "passed");
  assert.deepEqual(await inspectBuild({ stateDir, buildId: result.buildId }), result);
  assert.equal(result.packageDigest, repaired.packageDigest);
  assert.notEqual(first.packageDigest, repaired.packageDigest);
  assert.equal((await resolveRevision(stateDir, result.revisionId)).packageDir, join(buildDir, repaired.package));
});

test("derived repair describes a truncated read after two independently verified writes", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const { root, stateDir, generate } = await generationFixture(t);
  const specPath = join(root, "listing.md");
  const laterExercise = "squat " + "tempo ".repeat(25) + "marker";
  await writeFile(specPath, `# Workout Exercise Listing Specification

## Purpose

Review the exercises recorded during a week without missing any logged working sets.

## Requirements

### Requirement: List all logged working exercises
The app SHALL save working sets through recordWorkoutSet, count them through weeklyTotals, and list the working exercises in alphabetical order through weeklyExercises.

#### Scenario: Return an exercise for each of two working sets
- **WHEN** a user records five bench press repetitions on 2026-12-01 and eight repetitions for the exercise named "${laterExercise}" on 2026-12-02
- **THEN** weeklyTotals returns two working sets and weeklyExercises lists both exercises

#### Scenario: Order working exercises by name
- **WHEN** a user records the same two working sets on those dates
- **THEN** weeklyExercises lists bench press first
`);
  const writes = [["2026-12-01", "bench press", 5], ["2026-12-02", laterExercise, 8]].map(
    ([date, exercise, repetitions]) => ({
      action: "call", operation: "recordWorkoutSet", endpoint: workoutMcpPath, effect: "write",
      arguments: { date, exercise, repetitions },
    }));
  const list = { ...readTotal, operation: "weeklyExercises", endpoint: workoutMcpPath };
  const count = [
    { ...readTotal, endpoint: workoutMcpPath },
    { action: "assert-result", path: ["workingSets"], comparison: "equals", expected: 2 },
  ];
  const checkItem = (index, expected) => ({ action: "assert-result", path: ["exercises", index], comparison: "equals", expected });
  const checks = [
    { scenario: "S1", steps: [...writes, { ...list, saveAs: "list" }, ...count, { ...checkItem(1, laterExercise), result: "list" }] },
    { scenario: "S2", steps: [...writes, ...count, list, checkItem(0, "bench press")] },
  ];

  let repairInput;
  const hook = "pb_hooks/mcp.js";
  const report = "workouts.weeklyReport(event.app, week";
  const limited = `${report}, 1).entries`;
  const full = `${report}).entries`;
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 1,
    verificationPlanner: { plan: () => ({ status: "planned", checks }) },
    builder: {
      ...baseBuilder,
      async implement({ workspace }) {
        await writeWorkoutSource(workspace);
        await addGatewayFixture(workspace, { revised: true });
        await workspace.writeSource("pb_hooks/app-surfaces.json", JSON.stringify({ mcp: { path: workoutMcpPath } }));
        const queries = "pb_hooks/workouts.js";
        await workspace.replaceSource(queries, "function weeklyReport(app, monday) {", "function weeklyReport(app, monday, limit = 0) {");
        await workspace.replaceSource(queries, '"-date,id", 0, 0, {', '"-date,id", limit, 0, {');
        await workspace.replaceSource(hook, full, limited);
      },
      async repair({ workspace, failure }) {
        repairInput = failure;
        await workspace.replaceSource(hook, limited, full);
      },
    },
  });
  assert.equal(result.status, "passed", result.message ?? result.verification?.stderr ?? JSON.stringify(result.diagnostics));
  assert.equal(result.attempts.length, 2);
  const [failed, repaired] = result.attempts;
  assert.equal(failed.status, "failed");
  assert.deepEqual(repairInput.verification, failed.verification);
  assert.match(repairInput.verification.stderr, /MCP operation "weeklyExercises" supplied the result\. The returned array had length 1\./);
  const [missing, wrongFirst] = repairInput.verification.scenarios;
  for (const outcome of [missing, wrongFirst]) {
    assert.deepEqual(outcome.steps.slice(0, 2).map(step => [step.target, step.replayVerified]),
      [["recordWorkoutSet", true], ["recordWorkoutSet", true]]);
    const total = outcome.steps.find(step => step.target?.[0] === "workingSets");
    assert.equal(total.observed, 2);
    assert.equal(total.status, "passed");
    const assertion = outcome.steps.at(-1);
    assert.equal(assertion.status, "failed");
    assert.equal(assertion.comparison, "equals");
    const { operation, callStep, container } = assertion.source;
    assert.equal(operation, "weeklyExercises");
    assert.equal(outcome.steps[callStep - 1].target, operation);
    assert.deepEqual(container.path, ["exercises"]);
    assert.equal(container.arrayLength, 1);
    assert.match(container.preview, /^\[ 'squat /);
    assert.doesNotMatch(container.preview, /marker/);
    assert.ok(container.preview.length <= 240);
  }
  assert.deepEqual(missing.steps.at(-1).target, ["exercises", 1]);
  assert.equal(missing.steps.at(-1).expected, laterExercise);
  assert.deepEqual(missing.steps.at(-1).observed, { missing: true });
  assert.deepEqual(wrongFirst.steps.at(-1).target, ["exercises", 0]);
  assert.equal(wrongFirst.steps.at(-1).expected, "bench press");
  assert.equal(wrongFirst.steps.at(-1).observed, laterExercise);

  assert.equal(failed.verification.checkDigest, result.checks.digest);
  assert.equal(repaired.verification.checkDigest, result.checks.digest);
  const retainedPlan = JSON.parse(await readFile(join(buildDirectory(stateDir, result.buildId), result.checks.path), "utf8"));
  assert.equal(retainedPlan.version, 1);
  assert.deepEqual(retainedPlan.cases.map(({ steps }) => steps), checks.map(({ steps }) => steps));
  const passingAssertions = repaired.verification.scenarios.map(scenario => scenario.steps.at(-1));
  assert.deepEqual(passingAssertions.map(({ status, observed, source }) => [status, observed, source]), [
    ["passed", laterExercise, undefined], ["passed", "bench press", undefined],
  ]);
});

async function countOnlyNewSets(workspace) {
  await addWorkoutBreakdown(workspace);
  const module = "pb_hooks/workouts.js";
  await workspace.writeSource("pb_migrations/1796238902_add_breakdown_marker.js", `migrate(app => {
    const sets = app.findCollectionByNameOrId("workout_sets");
    sets.fields.add(new BoolField({ name: "included_in_breakdown" }));
    app.save(sets);
  });\n`);
  await workspace.replaceSource(module, "    app.save(record);",
    '    record.set("included_in_breakdown", true);\n    app.save(record);');
  await workspace.replaceSource(module, '            setType: record.getString("set_type"),',
    '            setType: record.getString("set_type"),\n            included: record.getBool("included_in_breakdown"),');
  await workspace.replaceSource(module, "    for (const { exercise, setType } of entries) {",
    "    for (const { exercise, setType, included } of entries) {");
  await workspace.replaceSource(module, "            workingSets += 1;", "            workingSets += 1;\n            if (!included) continue;");
}

test("derived transition checks withhold a revision that only counts new records", {
  skip: process.platform !== "darwin" && "generated execution requires the macOS sandbox",
}, async t => {
  const { root, stateDir, command, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  const revisedPath = join(root, "revised.md");
  await writeFile(specPath, spec);
  await writeFile(revisedPath, revisedSpec);
  const base = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0, builder: baseBuilder,
    verificationPlanner: { plan: () => ({ status: "planned", checks: [originalCheck] }) },
  });
  assert.equal(base.status, "passed", base.message ?? base.verification?.stderr);

  const appId = "derived-check-live-workout";
  const live = [["2026-12-03", "deadlift", "3", "working", "75 kg"]];
  await withDeployment(command, base.revisionId, appId, await localPort(), async liveURL => {
    await inBrowser(liveURL, "live base workout", page => logSets(page, live));
    const update = await revisePackage({
      stateDir, specPath: revisedPath, baseRevisionId: base.revisionId, maxRepairs: 0,
      verificationPlanner: {
        plan(input) {
          assert.deepEqual(input.scenarios.map(scenario => scenario.id), ["S2", "S3"]);
          assert.deepEqual(input.coverage, { S1: "retained", S2: "needs-check", S3: "needs-check" });
          assert.deepEqual(input.base.scenarios, []);
          assert.deepEqual(input.base.coverage, { B1: { status: "retained", currentScenario: "S1" } });
          return {
            status: "planned",
            checks: [{ scenario: "S2", steps: [...seed, ...observeBreakdown] }],
            transitions: [{ scenario: "S3", baseSteps: seed, candidateSteps: observeBreakdown }],
          };
        },
      },
      builder: {
        identity: { provider: "scripted", model: "workout-revision" },
        plan: () => ({
          design: "Add the per-exercise breakdown.", tasks: ["Compute counts by exercise."],
          interfaceChanges: "Add workingSetsByExercise to weeklyTotals.", migration: "Add a breakdown marker to each set.",
        }),
        async implement({ workspace }) {
          await expectMcpTotal(liveURL, week, 1, "while building an update");
          await countOnlyNewSets(workspace);
        },
      },
    });
    assert.equal(update.status, "failed", update.message ?? update.verification?.stderr);
    assert.equal(update.revisionId, undefined);
    assert.equal(update.checks.baseCheckDigest, base.checks.digest);
    assert.equal(update.attempts.length, 1);
    const [attempt] = update.attempts;
    assert.equal(attempt.basePackageDigest, base.packageDigest);
    assert.equal(attempt.infrastructure, false);
    assert.equal(attempt.verification.checkDigest, update.checks.digest);
    const outcomes = attempt.verification.scenarios.map(({ scenario, phase, status }) => [scenario, phase, status]);
    assert.deepEqual(outcomes, [
      [freshScenario, "candidate", "passed"], [persistenceScenario, "retained", "passed"],
      [upgradeScenario, "transition", "failed"],
    ]);
    const [fresh, , transition] = attempt.verification.scenarios;
    assert.deepEqual(fresh.steps.at(-1).observed, breakdown);
    assert.equal(transition.failedPhase, "candidate");
    assert.equal(transition.steps.find(step => step.phase === "base" && step.action === "assert-text").observed, "1");
    assert.deepEqual(transition.steps.at(-1).expected, breakdown);
    assert.deepEqual(transition.steps.at(-1).observed, {});
    assert.match(attempt.verification.stderr, /FAIL Count working sets logged under the base revision .*observed \{\}/);
    assert.equal(await digestPackage(join(buildDirectory(stateDir, update.buildId), attempt.package)), attempt.packageDigest);
    await assert.rejects(resolveRevision(stateDir, `rev-${update.buildId}`), /Unknown or unpublished revision/);

    await expectMcpTotal(liveURL, week, 1, "after rejecting the update");
    await inBrowser(liveURL, "live workout after rejecting the update", async page => {
      await viewWeek(page, week);
      await expectHistory(page, week, live);
    });
    assert.equal((await readFile(join(stateDir, "apps", appId, "revision"), "utf8")).trim(), base.revisionId);
  });
});
