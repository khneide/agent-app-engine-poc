import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deriveVerification, extractScenarios, readFrozenChecks } from "./verification-plan.mjs";

const spec = `# Saved Records Specification

## Purpose

Look up saved records and distinguish missing records.

## Requirements

### Requirement: Lookup by stable identifier
The read operation lookup takes a record id and an unknown id returns a not-found result.

#### Scenario: An unknown id reports not-found
- **GIVEN** no record with id \`nope\`
- **WHEN** the agent calls \`lookup\` with id \`nope\`
- **THEN** the result reports not-found
`;
const lookup = { action: "call", operation: "lookup", effect: "read", arguments: { id: "nope" } };
const semantic = { ...lookup, expectNotFound: { argument: "id", representation: "either" } };
const check = step => ({ scenario: "S1", steps: [step] });
const plan = step => ({ status: "planned", checks: [check(step)] });
const correction = step => ({ status: "corrected", checks: [{ scenario: "S1", entries: [{ steps: [step] }] }] });

async function fixture(t, submission = spec) {
  const root = await mkdtemp(join(tmpdir(), "verification-contracts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "spec.md"), submission);
  return root;
}

test("a bare tool error does not cover a semantic not-found scenario", async t => {
  const root = await fixture(t);
  const weak = { ...lookup, expectError: true };
  const result = await deriveVerification({
    buildDir: root,
    planner: { async plan({ scenarios, correction: retry }) {
      assert.match(scenarios[0].mcpObservations[0], /expectNotFound on lookup.*representation either/);
      if (!retry) return plan(weak);
      assert.equal(retry.mode, "scoped");
      assert.deepEqual(retry.targets, { checks: [{ scenario: "S1", entries: [check(weak)] }] });
      assert.equal(retry.diagnostics[0].code, "missing-not-found-assertion");
      assert.equal(retry.diagnostics[0].scenarioId, "S1");
      await assert.rejects(access(join(root, "checks.json")), { code: "ENOENT" });
      return correction(semantic);
    } },
  });
  assert.equal(result.status, "planned", result.message);
  assert.deepEqual((await readFrozenChecks(root, result.checks)).cases[0].steps, [semantic]);
  const evidence = JSON.parse(await readFile(join(root, "verification-planning", "rejected-1.json")));
  assert.deepEqual(evidence.previousDraft, plan(weak));
});

test("a not-found removal also checks preservation when the spec requires it", async t => {
  const root = await fixture(t, spec.replaceAll("lookup", "remove")
    .replace("The read operation", "The write operation")
    .replace("the result reports not-found", "the result reports not-found and every existing record remains"));
  const remove = { ...semantic, operation: "remove", effect: "write" };
  const list = saveAs => ({ action: "call", operation: "list", effect: "read", arguments: {}, saveAs });
  const steps = [list("before"), remove, list("after"), {
    action: "assert-collection-change", before: "before", after: "after", path: ["items"], identity: ["id"],
    removed: 0, minRemaining: 1,
  }];
  const result = await deriveVerification({
    buildDir: root,
    planner: { plan: ({ correction: retry }) => {
      if (!retry) return plan(remove);
      assert.equal(retry.mode, "scoped");
      assert.deepEqual(retry.diagnostics.map(({ code }) => code), ["missing-mutation-assertion"]);
      return { status: "corrected", checks: [{ scenario: "S1", entries: [{ steps }] }] };
    } },
  });
  assert.equal(result.status, "planned", result.message);
  assert.deepEqual((await readFrozenChecks(root, result.checks)).cases[0].steps, steps);
});

test("a not-found assertion stays tied to the requested operation, identifier, and wire contract", async t => {
  const explicitError = spec.replace("the result reports not-found",
    "the result reports not-found with `isError` set to `true` and message `No such record`");
  const explicitResult = spec.replace("the result reports not-found",
    'the result reports not-found as the structured result `{"exists":false}`');
  const subjects = [
    ["different operation", spec, { ...semantic, operation: "inspect" }, false],
    ["different identifier", spec, { ...semantic, arguments: { id: "other" } }, false],
    ["invented error wire form", spec, { ...semantic, expectNotFound: { argument: "id", representation: "tool-error" } }, false],
    ["explicit error needs exact payload", explicitError,
      { ...semantic, expectNotFound: { argument: "id", representation: "tool-error" } }, false],
    ["exact error shape", explicitError,
      { ...semantic, expectNotFound: { argument: "id", representation: "tool-error", expected: "No such record" } }, true],
    ["explicit result cannot loosen to either", explicitResult, semantic, false],
    ["exact structured result", explicitResult,
      { ...semantic, expectNotFound: { argument: "id", representation: "structured-result", expected: { exists: false } } }, true],
  ];
  for (const [name, input, step, passes] of subjects) {
    await t.test(name, async t => {
      const root = await fixture(t, input);
      const result = await deriveVerification({
        buildDir: root,
        planner: { plan: ({ correction }) => correction ? { status: "corrected" } : plan(step) },
      });
      assert.equal(result.status, passes ? "planned" : "failed", result.message);
      if (passes) {
        assert.deepEqual((await readFrozenChecks(root, result.checks)).cases[0].steps, [step]);
      } else {
        assert.equal(result.diagnostics[0].code, "missing-not-found-assertion");
        await assert.rejects(access(join(root, "checks.json")), { code: "ENOENT" });
      }
    });
  }
});

test("new checks do not reinterpret an older frozen error expectation", async t => {
  const baseDir = await fixture(t);
  const weak = { ...lookup, expectError: true };
  const digest = value => `sha256:${createHash("sha256").update(value).digest("hex")}`;
  const bytes = JSON.stringify({ version: 1, specDigest: digest(spec), changes: [],
    cases: [{ scenario: extractScenarios(spec)[0], steps: [weak] }] });
  const checks = { path: "checks.json", digest: digest(bytes) };
  await writeFile(join(baseDir, checks.path), bytes);
  const base = { revisionId: "old-revision", buildDir: baseDir, spec: Buffer.from(spec), checks };
  const transition = {
    scenario: "S1",
    baseSteps: [{ action: "call", operation: "record", effect: "write", arguments: { id: "other" } }],
    candidateSteps: [semantic],
  };
  const unchanged = await fixture(t);
  const inherited = await deriveVerification({
    buildDir: unchanged, base,
    planner: { plan: ({ coverage }) => {
      assert.equal(coverage.S1, "retained");
      return { status: "planned", checks: [], transitions: [transition] };
    } },
  });
  assert.equal(inherited.status, "planned", inherited.message);
  assert.deepEqual((await readFrozenChecks(unchanged, inherited.checks)).cases
    .filter(item => item.inherited).map(item => item.steps), [[weak]]);
  const root = await fixture(t, spec.replace("returns a not-found result", "reports not-found independently of the wire form"));
  const result = await deriveVerification({
    buildDir: root, base,
    planner: { plan: () => ({
      ...plan(semantic),
      baseChanges: [{ baseScenario: "B1", scenario: "S1", reason: "The revised expectation permits either not-found representation." }],
      transitions: [transition],
    }) },
  });
  assert.equal(result.status, "planned", result.message);
  const original = await readFrozenChecks(baseDir, checks);
  assert.deepEqual(original.cases[0].steps, [weak]);
  const revised = await readFrozenChecks(root, result.checks);
  assert.equal(revised.changes[0].baseScenario.id, "B1");
  assert.ok(revised.cases.every(item => !item.inherited));
});

const tableSpec = `# Catalog Specification

## Purpose

Review the catalog list in the browser.

## Requirements

### Requirement: Show the catalog in a browser table
The table SHALL show item names next to their families. Additional columns are allowed.

#### Scenario: Inspect the ordered names and their associated families
- **WHEN** the user opens the browser listing
- **THEN** there are two data rows in order Maple, Oak
- **AND** each row also shows the family's name, Verde and Gold respectively
`;

test("new plans respect an explicit allowance for extra columns", async t => {
  const open = { action: "open", path: "/" };
  const whole = { action: "assert-table", comparison: "equals", rows: [["Maple", "Verde"], ["Oak", "Gold"]] };
  const namedSpec = tableSpec.replace("show item names next to their families", "use columns named `Name` and `Family`");
  for (const [submission, projection] of [
    [tableSpec, { cellComparison: "contains" }],
    [namedSpec, { columns: ["Name", "Family"] }],
  ]) {
    const root = await fixture(t, submission);
    const scoped = { ...whole, ...projection };
    const result = await deriveVerification({
      buildDir: root,
      planner: { plan: ({ scenarios, correction }) => {
        assert.match(scenarios[0].browserObservations.at(-1), projection.columns ? /select the specified headers/ : /within each ordered row/);
        if (correction) {
          assert.equal(correction.mode, "scoped");
          assert.deepEqual(correction.diagnostics.map(({ code }) => code), ["overly-specific-table-assertion"]);
          return { status: "corrected", checks: [{ scenario: "S1", entries: [{ steps: [open, scoped] }] }] };
        }
        return { status: "planned", checks: [{ scenario: "S1", steps: [open, whole] }] };
      } },
    });
    assert.equal(result.status, "planned", result.message);
    assert.deepEqual((await readFrozenChecks(root, result.checks)).cases[0].steps, [open, scoped]);
  }
});
