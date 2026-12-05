import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { generationFixture } from "./generation-fixture.mjs";

const mcpSpec = `# Record deletion

## Purpose

Make separate records with identical names independently removable.

## Requirements

### Requirement: Remove exactly the selected record

The app SHALL offer MCP operations addEntry(name), listEntries(), and removeEntry(id). The write removes the single record with the supplied stable ID, and other stored records remain unchanged.

#### Scenario: Delete one of two identical records
- **GIVEN** two records named \`Grey\` with distinct IDs
- **WHEN** the agent calls \`removeEntry\` with the ID of the first record
- **THEN** \`listEntries\` returns exactly one \`Grey\` record
`;

const browserSpec = `# Confirmation

## Purpose

Delete a single browser record with an explicit confirmation step.

## Requirements

### Requirement: Confirm browser deletion

The browser SHALL require explicit confirmation before removing a row and its record.

#### Scenario: Confirm the deletion of a duplicate entry
- **GIVEN** two identical rows named Grey
- **WHEN** the user activates the first row's Delete button and confirms
- **THEN** the page has exactly one data row
`;

const row = ["Grey", "Delete"];
const seed = saveAs => ({ action: "call", operation: "addEntry", effect: "write", arguments: { name: "Grey" }, saveAs });
const list = saveAs => ({ action: "call", operation: "listEntries", effect: "read", arguments: {}, saveAs });
const mcpCheck = {
  scenario: "S1", steps: [
    seed("first"), seed("second"), list("before"),
    { action: "assert-count", result: "before", path: ["items"], expected: 2 },
    { action: "call", operation: "removeEntry", effect: "write", arguments: {},
      fromResults: [{ argument: "id", result: "first", path: ["id"] }] },
    list("after"),
    { action: "assert-result", result: "after", path: ["items", 0, "name"], comparison: "equals", expected: "Grey" },
    { action: "assert-count", result: "after", path: ["items"], expected: 1 },
    { action: "assert-collection-change", before: "before", after: "after", path: ["items"], identity: ["id"],
      removed: 1, minRemaining: 1, target: { result: "first", path: ["id"] } },
  ],
};

const hooks = "pb_hooks/entries.pb.js";
const plan = () => ({ design: "Store independent entries in PocketBase.", tasks: ["Expose entry operations."] });

async function writePackage(workspace, { removal = "", mode, alsoExposeMcp = false } = {}) {
  const mutation = removal || "app.delete(app.findRecordById('entries', args.id));";
  const browser = Boolean(mode);
  const mcp = !browser || alsoExposeMcp;
  await workspace.writeSource("pb_hooks/app-surfaces.json", JSON.stringify({
    ...(browser && { browser: { path: "/" } }), ...(mcp && { mcp: { path: "/mcp" } }),
  }));
  await workspace.writeSource("pb_migrations/1796169600_create_entries.js", `
    migrate(app => {
      app.save(new Collection({ name: "entries", type: "base", fields: [
        { name: "name", type: "text", required: true },
        { name: "memo", type: "text" },
      ] }));
    }, app => app.delete(app.findCollectionByNameOrId("entries")));
  `);
  await workspace.writeSource("pb_hooks/entries.js", `
    function add(app, args) {
      const entry = new Record(app.findCollectionByNameOrId("entries"));
      entry.set("name", args.name);
      app.save(entry);
      return { id: entry.id, name: entry.getString("name") };
    }
    function list(app) {
      return app.findRecordsByFilter("entries", "", "id", 100, 0);
    }
    function remove(app, args) {
      ${mutation}
      return { removed: true };
    }
    module.exports = { add, list, remove };
  `);
  await workspace.writeSource(hooks, `
    routerAdd("GET", "/healthz", e => e.json(200, { status: "ok" }));
    ${browser ? browserHooks(mode) : ""}
    ${mcp ? mcpHooks : ""}
  `);
}

const mcpHooks = `
  routerAdd("GET", "/mcp", e => e.noContent(405));
  routerAdd("POST", "/mcp", e => {
    const entries = require(__hooks + "/entries.js");
    const writes = require(__hooks + "/app-engine-write.js");
    const { id, method, params } = JSON.parse(toString(e.request.body));
    if (id === undefined) return e.noContent(202);
    const inputSchema = key => ({ type: "object", required: key ? [key] : [],
      properties: key ? { [key]: { type: "string" } } : {}, additionalProperties: false });
    let result;
    if (method === "initialize") {
      result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: "records", version: "1.0.0" } };
    } else if (method === "tools/list") {
      result = { tools: [
        { name: "addEntry", inputSchema: inputSchema("name"), annotations: { readOnlyHint: false, idempotentHint: true } },
        { name: "removeEntry", inputSchema: inputSchema("id"), annotations: { readOnlyHint: false, idempotentHint: true } },
        { name: "listEntries", inputSchema: inputSchema(), annotations: { readOnlyHint: true } },
      ] };
    } else if (params.name === "listEntries") {
      const items = entries.list(e.app).map(entry => ({ id: entry.id, name: entry.getString("name"), memo: entry.getString("memo") }));
      result = { structuredContent: { items }, content: [] };
    } else {
      result = writes.apply(e.app, params, params.name === "addEntry" ? entries.add : entries.remove);
    }
    return e.json(200, { jsonrpc: "2.0", id, result });
  });
`;

function browserHooks(mode) {
  const handler = mode === "custom"
    ? "chosen = form; document.querySelector('dialog').showModal();"
    : `${mode === "eager" ? 'await fetch(form.action, { method: "POST" });' : ""}
       if (confirm("Delete this entry?")) form.submit();
       ${mode === "cancel-writes" ? "else form.closest('tr').remove();" : ""}`;
  const markup = `
    <form method="post" action="/add"><label>Name <input name="name"></label><button>Add</button></form>
    <dialog aria-label="Remove entry">
      <p>Delete this entry?</p>
      <form method="dialog"><button>Keep entry</button></form>
      <button type="button" id="commit">Remove entry</button>
    </dialog>
    <script>
      let chosen;
      document.getElementById('commit').onclick = () => chosen.submit();
      for (const button of document.querySelectorAll('.delete')) button.onclick = async () => {
        const form = button.form;
        ${handler}
      };
    </script>`;
  return `
    routerAdd("GET", "/{\$}", e => {
      const entries = require(__hooks + "/entries.js");
      const escape = name => name.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
      const rows = entries.list(e.app).map(entry =>
        '<tr><td>' + escape(entry.getString("name")) + '</td><td><form method="post" action="/remove/' + entry.id +
          '"><button type="button" class="delete">Delete</button></form></td></tr>').join("");
      return e.html(200, '<table aria-label="Entries"><tbody>' + rows + '</tbody></table>' + ${JSON.stringify(markup)});
    });
    routerAdd("POST", "/add", e => {
      const form = new DynamicModel({ name: "" });
      e.bindBody(form);
      require(__hooks + "/entries.js").add(e.app, form);
      return e.redirect(303, "/");
    });
    routerAdd("POST", "/remove/{id}", e => {
      require(__hooks + "/entries.js").remove(e.app, { id: e.request.pathValue("id") });
      return e.redirect(303, "/");
    });
  `;
}

function builder(options) {
  return { identity: { provider: "scripted", model: "record-deletion" }, plan,
    implement: ({ workspace }) => writePackage(workspace, options) };
}

test("derived deletion rejects an acknowledged no-op on two identical records and reuses the same plan for repair", async t => {
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  await writeFile(specPath, mcpSpec);
  let frozenBytes, repairEvidence, plannerCalls = 0;
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 1,
    verificationPlanner: { plan() { plannerCalls += 1; return { status: "planned", checks: [mcpCheck] }; } },
    builder: {
      ...builder({ removal: "/* Acknowledge the delete without touching either record. */" }),
      async repair({ workspace, failure }) {
        repairEvidence = failure.verification;
        frozenBytes = await readFile(join(workspace.sourceDir, "..", "..", "checks.json"));
        await workspace.replaceSource("pb_hooks/entries.js", "/* Acknowledge the delete without touching either record. */",
          "app.delete(app.findRecordById('entries', args.id));");
      },
    },
  });
  assert.equal(result.status, "passed", result.message);
  assert.equal(plannerCalls, 1);
  const [failure, repaired] = result.attempts;
  assert.equal(failure.status, "failed");
  const [scenario] = failure.verification.scenarios;
  assert.equal(scenario.steps.find(step => step.target === "removeEntry").replayVerified, true);
  assert.equal(scenario.steps.at(-2).status, "passed", "the old first-position value check misses the no-op");
  assert.equal(scenario.steps.at(-1).action, "assert-count");
  assert.equal(scenario.steps.at(-1).observed, 2);
  assert.deepEqual(repairEvidence, failure.verification);
  assert.equal(repaired.verification.checkDigest, failure.verification.checkDigest);
  assert.deepEqual(await readFile(join(root, "state", "builds", result.buildId, "checks.json")), frozenBytes);
  const passed = repaired.verification.scenarios[0].steps.at(-1);
  assert.equal(passed.observed.removed, 1);
  assert.deepEqual(passed.observed.removedIdentities, passed.expected.removedIdentities);
  assert.ok(result.revisionId);
});

test("a real deletion at the right count must preserve the right identity and its values", async t => {
  for (const [variant, removal] of [
    ["wrong identical record", "app.delete(list(app).find(entry => entry.id !== args.id));"],
    ["survivor changed", `app.delete(app.findRecordById("entries", args.id));
      const [other] = list(app);
      other.set("memo", "changed unexpectedly");
      app.save(other);`],
  ]) {
    await t.test(variant, async t => {
      const { root, generate } = await generationFixture(t);
      const specPath = join(root, "spec.md");
      await writeFile(specPath, mcpSpec);
      const result = await generate({
        specPath, runnerPath: undefined, maxRepairs: 0,
        verificationPlanner: { plan: () => ({ status: "planned", checks: [mcpCheck] }) },
        builder: builder({ removal }),
      });
      assert.equal(result.status, "failed", result.message);
      assert.equal(result.revisionId, undefined);
      const steps = result.verification.scenarios[0].steps;
      assert.equal(steps.at(-2).observed, 1);
      const failure = steps.at(-1);
      assert.equal(failure.action, "assert-collection-change");
      assert.equal(failure.observed.removed, 1);
      if (variant === "wrong identical record") {
        assert.notDeepEqual(failure.observed.removedIdentities, failure.expected.removedIdentities);
      } else {
        assert.deepEqual(failure.observed.removedIdentities, failure.expected.removedIdentities);
        assert.equal(failure.observed.changed, 1);
      }
    });
  }
});

function browserCheck(mode) {
  const snapshot = (saveAs, fields = {}) => ({ action: "snapshot-table", name: "Entries", saveAs, ...fields });
  const open = { action: "open", path: "/" };
  const trigger = { action: "begin-confirmation", name: "Delete", row: { table: "Entries", index: 0 },
    ...(mode === "custom" && { dialog: "Remove entry" }) };
  const response = (response, name) => ({
    action: "respond-confirmation", response, ...(mode === "custom" && { name }),
  });
  const compare = (after, removed) => ({ action: "assert-collection-change", before: "before", after, removed });
  const add = [{ action: "fill", label: "Name", value: "Grey" }, { action: "click", role: "button", name: "Add" }];
  return { scenario: "S1", steps: [
    open, ...add, ...add, snapshot("before", { expectedCount: 2 }), trigger,
    snapshot("pending", { path: "/" }), compare("pending", 0),
    response("dismiss", "Keep entry"), snapshot("cancelled"), compare("cancelled", 0),
    trigger, response("accept", "Remove entry"),
    { action: "assert-table", name: "Entries", comparison: "equals", rows: [row] },
    snapshot("after"), compare("after", 1),
  ] };
}

test("browser confirmation guards both negative paths and permits native and in-page controls", async t => {
  for (const [mode, failurePoint] of [["native"], ["custom"], ["eager", "pending"], ["cancel-writes", "cancelled"]]) {
    await t.test(mode, async t => {
      const { root, generate } = await generationFixture(t);
      const specPath = join(root, "spec.md");
      await writeFile(specPath, mode === "custom"
        ? browserSpec.replace("The browser SHALL require explicit confirmation", "The browser SHALL require explicit confirmation (cancel with `Keep entry` and confirm with `Remove entry`)")
        : browserSpec);
      const result = await generate({
        specPath, runnerPath: undefined, maxRepairs: 0,
        verificationPlanner: { plan: () => ({ status: "planned", checks: [browserCheck(mode)] }) },
        builder: builder({ mode }),
      });
      assert.equal(result.status, failurePoint ? "failed" : "passed", result.message ?? result.verification?.stderr);
      const [scenario] = result.verification.scenarios;
      assert.equal(scenario.steps.find(step => step.action === "begin-confirmation").observed.kind, mode === "custom" ? "page" : "native");
      if (failurePoint) {
        assert.equal(result.revisionId, undefined);
        const failure = scenario.steps.at(-1);
        assert.equal(failure.target, failurePoint);
        assert.equal(failure.expected.removed, 0);
        assert.equal(failure.observed.removed, 1);
      } else {
        assert.equal(scenario.steps.at(-1).observed.removed, 1);
        assert.ok(result.revisionId);
      }
    });
  }
});

test("the worked confirmation example checks a real app's browser and MCP collections at each phase", async t => {
  const { root, generate } = await generationFixture(t);
  const specPath = join(root, "spec.md");
  const submitted = browserSpec
    .replace("before removing a row and its record.", "before removing a row and its record. The empty listing may omit the table.")
    .replace("two identical rows named Grey", "one row named Grey")
    .replace("the first row's", "the row's")
    .replace("the page has exactly one data row", "the row disappears and `listEntries` no longer returns that record");
  await writeFile(specPath, submitted);
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    verificationPlanner: { plan({ scenarios }) {
      const steps = scenarios[0].confirmationExample.map(step => step.action === "snapshot-table" && step.expectedCount === 0
        ? { ...step, allowMissing: true } : step);
      return { status: "planned", checks: [{ scenario: "S1", steps: [seed("seed"), ...steps] }] };
    } },
    builder: builder({ mode: "native", alsoExposeMcp: true }),
  });
  assert.equal(result.status, "passed", result.message ?? result.verification?.stderr);
  const [scenario] = result.verification.scenarios;
  assert.equal(scenario.steps.filter(step => step.target === "listEntries").length, 4);
  assert.deepEqual(scenario.steps.filter(step => step.action === "assert-collection-change")
    .map(step => [step.target, step.observed.removed]), [
    ["browserPending", 0], [["items"], 0], ["browserCancelled", 0], [["items"], 0],
    ["browserAccepted", 1], [["items"], 1],
  ]);
});
