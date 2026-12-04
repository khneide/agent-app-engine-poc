import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { generationFixture } from "./generation-fixture.mjs";

function specFor(requirement, scenarios) {
  return `# Catalog Specification

## Purpose

Review records by their visible values and look up records by their identifiers.

## Requirements

### Requirement: Observe catalog records
${requirement}

${scenarios.map(({ title, body }) => `#### Scenario: ${title}\n${body}`).join("\n\n")}
`;
}

async function verifyPackage(t, { requirement, scenarios, surfaces, hooks }) {
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, specFor(requirement, scenarios));
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    verificationPlanner: { plan: () => ({
      status: "planned", checks: scenarios.map(({ steps }, index) => ({ scenario: `S${index + 1}`, steps })),
    }) },
    builder: {
      identity: { provider: "scripted", model: "contract-fixture" },
      plan: () => ({ design: "Serve the catalog fixture.", tasks: ["Render the catalog test data."] }),
      async implement({ workspace }) {
        await workspace.writeSource("pb_hooks/app-surfaces.json", JSON.stringify(surfaces));
        await workspace.writeSource("pb_hooks/catalog.pb.js", `
          routerAdd("GET", "/healthz", e => e.json(200, { status: "ok" }));
          ${hooks}
        `);
      },
    },
  });
  assert.ok(result.verification?.scenarios, result.message);
  return result;
}

const expectedRows = [["Maple", "green"], ["Oak", "gold"]];
const headerless = expectedRows.map(([name, family]) => ["Delete", family, name]);
const table = { action: "assert-table", name: "Samples", comparison: "equals", rows: expectedRows };
const subset = { ...table, cellComparison: "contains" };
const selected = { ...table, columns: ["Name", "Family"] };

test("real browser tables preserve ordered row assertions at the selected cell scope", async t => {
  const specs = [
    { title: "Headerless rows include unrelated controls", assertion: subset, expected: headerless },
    { title: "Named headers select cells from a wider table", assertion: selected, headers: ["Action", "Family", "Name"],
      expected: expectedRows },
    { title: "Complete rows still match the whole layout", assertion: { ...table, rows: headerless }, expected: headerless },
    { title: "Complete rows still reject an extra cell", assertion: table, expected: headerless, fails: true },
    { title: "Cells from other rows cannot satisfy a row", assertion: subset,
      rows: [["Delete", "gold", "Maple"], ["Delete", "green", "Oak"]], fails: true },
    { title: "Rows in the wrong order fail", assertion: subset, rows: headerless.toReversed(), fails: true },
    { title: "Extra rows fail", assertion: subset, rows: [...headerless, headerless[0]], fails: true },
    { title: "Duplicate expectations need distinct cells", assertion: { ...subset, rows: [["Maple", "Maple"], expectedRows[1]] },
      fails: true },
    { title: "Duplicate visible column headers are ambiguous", assertion: selected, headers: ["Name", "Family", "Name"],
      expected: { missingColumns: [], ambiguousColumns: ["Name"] }, fails: true },
    { title: "Missing visible column headers are diagnosed", assertion: selected, headers: ["Action", "Variety", "Name"],
      expected: { missingColumns: ["Family"], ambiguousColumns: [] }, fails: true },
  ];
  const pages = specs.map(({ rows = headerless, headers }) => `<table aria-label="Samples">
    ${headers ? `<thead><tr>${headers.map(name => `<th scope="col">${name}</th>`).join("")}</tr></thead>` : ""}
    <tbody>${rows.map(row => `<tr>${row.map(text => `<td>${text}</td>`).join("")}</tr>`).join("")}</tbody>
  </table>`);
  const scenarios = specs.map(({ title, assertion }, index) => ({
    title,
    body: [
      "- **WHEN** the user opens the browser listing",
      "- **THEN** the page shows exactly two rows ordered Maple and Oak",
      "- **AND** each row shows the associated color beside the name",
      assertion.columns && "- **AND** the table has columns named `Name` and `Family`",
      (assertion.columns || assertion.cellComparison) && "- **AND** additional columns are allowed",
    ].filter(Boolean).join("\n"),
    steps: [{ action: "open", path: `/?sample=${index}` }, assertion],
  }));
  const result = await verifyPackage(t, {
    requirement: "The browser table SHALL show sample names and colors together.",
    scenarios, surfaces: { browser: { path: "/" } },
    hooks: `routerAdd("GET", "/{$}", e => e.html(200, ${JSON.stringify(pages)}[e.request.url.query().get("sample")]));`,
  });
  assert.equal(result.status, "failed");
  assert.equal(result.revisionId, undefined);
  assert.equal(result.verification.scenarios.length, specs.length);
  for (const [index, fixture] of specs.entries()) {
    const sample = result.verification.scenarios[index];
    assert.equal(sample.status, fixture.fails ? "failed" : "passed", `${fixture.title}: ${sample.message}`);
    const observation = sample.steps.at(-1);
    assert.equal(observation.action, "assert-table");
    assert.deepEqual(observation.expected, fixture.assertion.rows);
    assert.deepEqual(observation.observed, fixture.expected ?? fixture.rows ?? headerless);
  }
});

const outcomes = [
  { id: "missing", result: { id: "missing", deleted: false }, write: true },
  { id: "named-missing", toolError: 'Not found: no record with id "named-missing".' },
  { id: "coded-missing", result: { id: "coded-missing", status: "NOT_FOUND" } },
  { id: "generic-error", toolError: "An error occurred.", fails: true },
  { id: "method-error", toolError: "Method not found.", fails: true },
  { id: "bad-id-error", toolError: 'Not found: no record with id "different".', fails: true },
  { id: "bad-id-result", result: { id: "different", status: "not_found" }, fails: true },
  { id: "contradiction", result: { id: "contradiction", status: "not_found", found: true }, fails: true },
  { id: "bare-false", result: { deleted: false }, fails: true },
  { id: "http-error", httpError: true, fails: true },
  { id: "rpc-error", rpcError: true, fails: true },
  { id: "missing-receipt", result: { id: "missing-receipt", deleted: false }, write: true, skipReceipt: true, fails: true },
  { id: "exact-error", toolError: "No matching record", representation: "tool-error", expected: "No matching record" },
  { id: "wrong-error-format", result: { status: "not_found" }, representation: "tool-error", expected: "No matching record", fails: true },
  { id: "exact-result", result: { exists: false }, representation: "structured-result", expected: { exists: false } },
  { id: "wrong-result-format", toolError: "Record not found.", representation: "structured-result", expected: { exists: false }, fails: true },
  { id: "wrong-exact-payload", result: { exists: false, extra: true },
    representation: "structured-result", expected: { exists: false }, fails: true },
];

test("real MCP responses distinguish missing records, tool errors, and transport failures", async t => {
  const scenarios = outcomes.map(({ id, write, representation = "either", expected }) => {
    const operation = write ? "remove" : "lookup";
    const outcome = representation === "tool-error" ? ` with \`isError\` set to \`true\` and message \`${expected}\``
      : representation === "structured-result" ? ` as the structured result \`${JSON.stringify(expected)}\`` : "";
    return {
      title: `Observe missing identifier ${id}`,
      body: `- **GIVEN** no record with id \`${id}\`\n- **WHEN** the agent calls \`${operation}\` with id \`${id}\`\n- **THEN** the result reports not-found${outcome}`,
      steps: [{
        action: "call", operation, effect: write ? "write" : "read", arguments: { id },
        expectNotFound: { argument: "id", representation, ...(expected !== undefined && { expected }) },
      }],
    };
  });
  scenarios.push({
    title: "A successful write replays the same result",
    body: "- **WHEN** the agent calls remove for the existing record\n- **THEN** the result reports that the record was removed",
    steps: [
      { action: "call", operation: "remove", effect: "write", arguments: { id: "existing" } },
      { action: "assert-result", comparison: "equals", expected: { id: "existing", deleted: true } },
    ],
  });
  const result = await verifyPackage(t, {
    requirement: "The MCP lookup and remove operations SHALL report not-found for an unknown identifier.",
    scenarios, surfaces: { mcp: { path: "/mcp" } },
    hooks: `
      routerAdd("GET", "/mcp", e => e.noContent(405));
      routerAdd("POST", "/mcp", e => {
        const { id, method, params } = e.requestInfo().body;
        if (id === undefined) return e.noContent(202);
        let result;
        switch (method) {
          case "initialize":
            result = {
              protocolVersion: params.protocolVersion, capabilities: { tools: {} },
              serverInfo: { name: "catalog", version: "1.0.0" },
            };
            break;
          case "tools/list":
            result = { tools: ["lookup", "remove"].map(name => ({
              name, description: "Returns a not-found result for an unknown id.",
              inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
              annotations: { readOnlyHint: name === "lookup", idempotentHint: true },
            })) };
            break;
          case "tools/call": {
            const recordId = params.arguments.id;
            const fixture = ${JSON.stringify(outcomes)}.find(item => item.id === recordId) ?? {
              write: true, result: { id: recordId, deleted: true },
            };
            if (fixture.httpError) return e.json(404, { message: "Record not found" });
            if (fixture.rpcError) {
              return e.json(200, { jsonrpc: "2.0", id, error: { code: -32000, message: "Record not found" } });
            }
            if (fixture.write && !fixture.skipReceipt) {
              const writes = require(__hooks + "/app-engine-write.js");
              result = writes.apply(e.app, params, () => fixture.result);
            } else if (fixture.toolError) {
              result = { isError: true, content: [{ type: "text", text: fixture.toolError }] };
            } else {
              result = { structuredContent: fixture.result, content: [] };
            }
            break;
          }
        }
        return e.json(200, { jsonrpc: "2.0", id, result });
      });
    `,
  });
  assert.equal(result.status, "failed");
  assert.equal(result.revisionId, undefined);
  assert.equal(result.verification.scenarios.length, scenarios.length);
  for (const [index, fixture] of outcomes.entries()) {
    const sample = result.verification.scenarios[index];
    assert.equal(sample.status, fixture.fails ? "failed" : "passed", `${fixture.id}: ${sample.message}`);
    const [call] = sample.steps;
    if (fixture.httpError || fixture.rpcError) {
      assert.equal(typeof call.observed, "string");
      assert.equal(call.notFound, undefined);
    } else if (fixture.skipReceipt) {
      assert.match(sample.message, /did not return a write receipt/);
    } else {
      const response = {
        representation: fixture.toolError ? "tool-error" : "structured-result",
        payload: fixture.toolError ?? fixture.result,
      };
      assert.deepEqual(fixture.fails ? call.observed : call.notFound, response);
      assert.equal(call.replayVerified, fixture.write ? true : undefined);
    }
  }
  const applied = result.verification.scenarios.at(-1);
  assert.equal(applied.status, "passed", applied.message);
  assert.equal(applied.steps[0].replayVerified, true);
});
