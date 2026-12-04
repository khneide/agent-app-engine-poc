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

const listingSpec = `# Sample Listing Specification

## Purpose

Show sample names alongside their assigned families on a browser page.

## Requirements

### Requirement: Browse the sample listing
The app SHALL show the assigned color of each sample name beside its family in a Samples table.

#### Scenario: Read the colored names and associated families in order
- **WHEN** the user opens the browser listing
- **THEN** the page shows exactly three rows ordered \`Amber\`, \`Falcon\`, \`Falcon\`
- **AND** each row shows its family beside the name: green, blue, and red respectively
- **AND** the names render in the assigned colors: \`#196e46\`, \`#1e3a8a\`, and \`#9e2b25\` respectively

#### Scenario: The empty view has zero rows
- **WHEN** the user opens the empty browser listing
- **THEN** the page shows no sample rows
`;
const sampleRows = [["Amber", "green"], ["Falcon", "blue"], ["Falcon", "red"]];
const sampleColors = { green: "#196e46", blue: "#1e3a8a", red: "#9e2b25" };
const listingChecks = [
  {
    scenario: "S1",
    steps: [
      { action: "open", path: "/" },
      { action: "assert-table", name: "Samples", comparison: "equals", rows: sampleRows },
      ...sampleRows.map(([text, family], index) => ({
        action: "assert-color", text, expected: sampleColors[family], row: { table: "Samples", index },
      })),
    ],
  },
  {
    scenario: "S2",
    steps: [
      { action: "open", path: "/?empty=true" },
      { action: "assert-table", name: "Samples", comparison: "equals", rows: [], allowMissing: true },
    ],
  },
];

test("derived browser checks observe computed colors and exact rows in a package", async t => {
  const reversed = sampleRows.toReversed();
  const mismatched = [["Amber", "blue"], ["Falcon", "green"], ["Falcon", "red"]];
  for (const variant of [
    { name: "correct rendering" },
    { name: "wrong computed color", failedAction: "assert-color", observed: "rgb(0, 0, 0)" },
    { name: "reversed rows", rows: reversed, failedAction: "assert-table", observed: reversed },
    { name: "unpaired cells", rows: mismatched, failedAction: "assert-table", observed: mismatched },
  ]) {
    await t.test(variant.name, async t => {
      const { root, generate } = await generationFixture(t);
      const specPath = join(root, "spec.md");
      await writeFile(specPath, listingSpec);
      const rows = (variant.rows ?? sampleRows).map(([name, family]) =>
        `<tr class="${family}"><th scope="row">${name}</th><td>${family}</td></tr>`).join("");
      const styles = Object.entries(sampleColors).map(([family, color]) =>
        `.${family} { color: ${variant.failedAction === "assert-color" && family === "blue" ? "black" : color} }`).join("");
      const listing = `<style>${styles} td { color: black }</style>
        <table aria-label="Samples">
          <thead><tr><th scope="col">Name</th><th scope="col">Family</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>`;
      const result = await generate({
        specPath, runnerPath: undefined, maxRepairs: 0,
        verificationPlanner: { plan: () => ({ status: "planned", checks: listingChecks }) },
        builder: {
          identity: { provider: "scripted", model: "sample-listing" },
          plan: () => ({ design: "Serve a sample listing.", tasks: ["Render the samples."] }),
          async implement({ workspace }) {
            await workspace.writeSource("pb_hooks/app-surfaces.json", '{"browser":{"path":"/"}}');
            await workspace.writeSource("pb_hooks/listing.pb.js", `
              routerAdd("GET", "/healthz", e => e.json(200, { status: "ok" }));
              routerAdd("GET", "/{\$}", e => e.html(200, e.request.url.query().get("empty")
                ? "<p>No entries</p>" : ${JSON.stringify(listing)}));
            `);
          },
        },
      });
      assert.equal(result.status, variant.failedAction ? "failed" : "passed", result.message);
      const [populated, empty] = result.verification.scenarios;
      assert.deepEqual(empty.steps.at(-1).observed, []);
      assert.equal(empty.status, "passed");
      if (variant.failedAction) {
        assert.equal(result.revisionId, undefined);
        const failed = populated.steps.find(step => step.status === "failed");
        assert.equal(failed.action, variant.failedAction);
        assert.deepEqual(failed.observed, variant.observed);
        if (variant.failedAction === "assert-color") {
          assert.equal(failed.target, "Falcon");
          assert.deepEqual(failed.row, { table: "Samples", index: 1 });
          assert.equal(failed.expected, "rgb(30, 58, 138)");
        } else {
          assert.deepEqual(failed.expected, sampleRows);
        }
      } else {
        assert.ok(result.revisionId);
        assert.deepEqual(populated.steps.filter(step => step.action === "assert-color").map(step => step.observed),
          ["rgb(25, 110, 70)", "rgb(30, 58, 138)", "rgb(158, 43, 37)"]);
      }
    });
  }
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
