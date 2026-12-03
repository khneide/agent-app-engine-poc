import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { generationFixture, writeWorkoutSource } from "./generation-fixture.mjs";

const spec = `# Workout Check Specification

## Purpose

Let the user log a workout set through the browser and read the working-set count over MCP.

## Requirements

### Requirement: A browser write is reflected in the weekly total
The app SHALL accept sets on the root page, retain them across restarts, and return their working-set count via the MCP read operation weeklyTotals.

#### Scenario: Log a set and view it after restart
- **WHEN** the user opens the week of 2026-11-30 and saves five bench press repetitions on 2026-12-01 as a working set
- **THEN** after restart, the history shows exactly one matching set and weeklyTotals for the week returns workingSets equal to 1
`;

const open = { action: "open", path: "/?weekStarting=2026-11-30" };
const fill = (label, value) => ({ action: "fill", label, value });

test("derived browser and MCP checks observe a real packaged app across a restart", async t => {
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, spec);
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    verificationPlanner: {
      plan: () => ({
        status: "planned",
        checks: [{
          scenario: "S1",
          steps: [
            open,
            fill("Date", "2026-12-01"), fill("Exercise", "bench press"), fill("Repetitions", "5"),
            { action: "select", label: "Set type", option: "Working" },
            { action: "click", role: "button", name: "Log set" },
            { action: "assert-text", role: "status", name: "Working sets", comparison: "equals", expected: "1" },
            { action: "restart" }, open,
            {
              action: "assert-table", name: "Set history", comparison: "equals",
              rows: [["2026-12-01", "bench press", "5", "working", "—"]],
            },
            {
              action: "call", operation: "weeklyTotals", effect: "read",
              arguments: { weekStarting: "2026-11-30" },
            },
            { action: "assert-result", comparison: "equals", expected: { workingSets: 1 } },
          ],
        }],
      }),
    },
    builder: {
      identity: { provider: "scripted", model: "workout" },
      plan: () => ({ design: "Use the existing workout fixture.", tasks: ["Write the workout app."] }),
      implement: ({ workspace }) => writeWorkoutSource(workspace),
    },
  });
  assert.equal(result.status, "passed", result.message ?? result.verification?.stderr);
  assert.equal(result.checks.digest, result.verification.checkDigest);
  const [observed] = result.verification.scenarios;
  assert.equal(observed.scenario, "Log a set and view it after restart");
  assert.equal(observed.status, "passed");
  assert.deepEqual(observed.steps.filter(step => Object.hasOwn(step, "observed")).map(step => step.observed),
    ["1", [["2026-12-01", "bench press", "5", "working", "—"]], { workingSets: 1 }]);
});

test("the verification browser cannot follow a redirect outside the package origin", async t => {
  let received = 0;
  const external = createServer((_request, response) => {
    received += 1;
    response.end("Text from the other service");
  });
  external.listen(0, "127.0.0.1");
  await once(external, "listening");
  t.after(() => new Promise(resolve => external.close(resolve)));
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, spec);
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    verificationPlanner: {
      plan: () => ({
        status: "planned",
        checks: [{ scenario: "S1", steps: [
          { action: "open", path: "/redirect" },
          { action: "assert-visible", text: "Text from the other service" },
        ] }],
      }),
    },
    builder: {
      identity: { provider: "scripted", model: "workout" },
      plan: () => ({ design: "Add a redirect to a package route for the browser test.", tasks: ["Write the test route."] }),
      async implement({ workspace }) {
        await writeWorkoutSource(workspace);
        await workspace.deleteSource("pb_hooks/app-surfaces.json");
        const url = `http://127.0.0.1:${external.address().port}/`;
        await workspace.writeSource("pb_hooks/redirect.pb.js",
          `routerAdd("GET", "/redirect", (e) => e.redirect(302, ${JSON.stringify(url)}));\n`);
      },
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.revisionId, undefined);
  assert.equal(received, 0);
  const [scenario] = result.verification.scenarios;
  assert.equal(scenario.steps[0].action, "open");
  assert.equal(scenario.steps[0].status, "failed");
  assert.match(scenario.steps[0].observed, /net::ERR_FAILED/);
});
