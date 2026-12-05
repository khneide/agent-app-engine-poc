import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { browserOutcomes } from "../../engine/verification-browser-outcomes.mjs";
import { extractScenarios } from "../../engine/verification-plan.mjs";
import { generationFixture } from "./generation-fixture.mjs";

const specPath = fileURLToPath(new URL(
  "../ink-swatch-log/visible-row/openspec/specs/ink-swatch-log/spec.md", import.meta.url,
));

const open = { action: "open", path: "/" };
function addSwatch(inkName, family) {
  return [
    { action: "fill", label: "Ink name", value: inkName },
    { action: "fill", label: "Color family", value: family },
    { action: "click", role: "button", name: "Add swatch" },
  ];
}
const setup = [open, ...addSwatch("Aurora Black", "black"), ...addSwatch("Diamant Grey", "grey")];
const row = { table: "Swatches", text: "Aurora Black" };
const label = { action: "assert-text", role: "button", name: "Delete", comparison: "equals", expected: "Delete", row };
const chip = {
  action: "assert-color", target: { role: "img", name: "Color chip" },
  property: "background-color", expected: "#1c1c1e", row,
};
const plan = (labelStep = label, chipStep = chip) => ({ status: "planned", checks: [
  { scenario: "S1", steps: [...setup, labelStep] },
  { scenario: "S2", steps: [...setup, chipStep] },
] });

test("the portable swatch scenarios require the rendered label and named chip in the specified row", async t => {
  const [labelScenario, chipScenario] = extractScenarios(await readFile(specPath, "utf8"));
  const wrongRow = { table: "Swatches", text: "Diamant Grey" };
  const visibleText = { action: "assert-visible", text: "Delete" };
  const accessibleClick = { action: "click", role: "button", name: "Delete", row: { table: "Swatches", index: 0 } };
  const neighboringInk = {
    action: "assert-color", text: "Aurora Black", property: "background-color", expected: "#1c1c1e", row,
  };
  for (const [scenario, valid, invalid] of [
    [labelScenario, label, [
      visibleText, accessibleClick, { ...label, role: "cell" }, { ...label, comparison: "contains" },
      { ...label, row: undefined }, { ...label, row: wrongRow },
    ]],
    [chipScenario, chip, [
      neighboringInk, { ...chip, property: "color" }, { ...chip, row: undefined }, { ...chip, row: wrongRow },
      { ...chip, target: { role: "img", name: "Color sample" } }, { ...chip, expected: "#112233" },
    ]],
  ]) {
    const outcomes = browserOutcomes(scenario);
    assert.equal(outcomes.length, 1, scenario.name);
    assert.ok(outcomes[0].covered([valid]), scenario.name);
    for (const step of invalid) assert.equal(outcomes[0].covered([step]), false, JSON.stringify(step));
  }

  const { generate } = await generationFixture(t);
  const result = await generate({
    specPath, runnerPath: undefined, maxRepairs: 0,
    builder: { get identity() { assert.fail("Invalid visual checks must stop before the builder."); } },
    verificationPlanner: {
      plan({ scenarios, correction }) {
        assert.deepEqual(scenarios.map(scenario => scenario.browserObservations), [
          [browserOutcomes(labelScenario)[0].description], [browserOutcomes(chipScenario)[0].description],
        ]);
        if (correction) return { status: "corrected" };
        const draft = plan(visibleText, neighboringInk);
        draft.checks[0].steps.splice(-1, 0, accessibleClick);
        return draft;
      },
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.stage, "verification-planning");
  assert.equal(result.revisionId, undefined);
  assert.deepEqual(result.diagnostics.map(({ code, scenarioId }) => [code, scenarioId]), [
    ["missing-browser-assertion", "S1"], ["missing-browser-assertion", "S2"],
  ]);
});

function builder(mode) {
  return {
    identity: { provider: "scripted", model: "swatch-visual-targets" },
    plan: () => ({ design: "Save and list swatches through PocketBase.", tasks: ["Render the swatch controls and chips."] }),
    async implement({ workspace }) {
      await workspace.writeSource("pb_hooks/app-surfaces.json", '{"browser":{"path":"/"}}');
      await workspace.writeSource("pb_migrations/1796169600_create_swatches.js", `
        migrate(app => {
          app.save(new Collection({
            name: "swatches", type: "base",
            fields: [
              { name: "ink_name", type: "text", required: true },
              { name: "family", type: "text", required: true },
            ],
          }));
        }, app => app.delete(app.findCollectionByNameOrId("swatches")));
      `);
      const form = `
        <form method="post" action="/api/regression/swatches">
          <label>Ink name <input name="inkName" required></label>
          <label>Color family <input name="family" required></label>
          <button>Add swatch</button>
        </form>`;
      await workspace.writeSource("pb_hooks/swatches.pb.js", `
        routerAdd("GET", "/healthz", e => e.json(200, { status: "ok" }));
        routerAdd("POST", "/api/regression/swatches", e => {
          const form = new DynamicModel({ inkName: "", family: "" });
          e.bindBody(form);
          const record = new Record(e.app.findCollectionByNameOrId("swatches"));
          record.set("ink_name", form.inkName);
          record.set("family", form.family);
          e.app.save(record);
          return e.redirect(303, "/");
        });
        routerAdd("GET", "/{\$}", e => {
          const mode = ${JSON.stringify(mode)};
          const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
          const rows = e.app.findRecordsByFilter("swatches", "", "ink_name", 20, 0).map(record => {
            const family = record.getString("family");
            const black = family === "black";
            const color = black ? "#1c1c1e" : "#5a5a5e";
            const chipName = mode === "renamed chip" && black ? "Other color" : "Color chip";
            const background = mode === "wrong background" && black ? "#5a5a5e"
              : mode === "different row" && !black ? "#1c1c1e" : color;
            const visibility = black && mode === "invisible chip" ? "opacity:0"
              : black && mode === "zero-size chip" ? "width:0;height:0" : "";
            const swatchChip = black && ["missing chip", "different row"].includes(mode) ? ""
              : '<span class="chip" role="img" aria-label="' + chipName + '" style="background-color:' +
                background + ';' + visibility + '"></span>';
            const button = black && mode === "glyph-only button"
              ? '<button type="button" class="glyph" aria-label="Delete"></button>'
              : '<button type="button"><span>Delete</span></button>';
            const chips = black && mode === "duplicate chip" ? swatchChip + swatchChip : swatchChip;
            return '<tr><th scope="row">' + chips + '<span style="color:' + color + '">' +
              escape(record.getString("ink_name")) + '</span></th><td>' + escape(family) +
              '</td><td>' + button + '</td></tr>';
          }).join("");
          return e.html(200, '<style>.chip{display:inline-block;width:12px;height:12px;margin-right:4px}' +
            '.glyph::before{content:"×"}</style>' + ${JSON.stringify(form)} +
            '<table aria-label="Swatches"><tbody>' + rows + '</tbody></table>');
        });
      `);
    },
  };
}

test("frozen visual checks observe a swatch label and chip in a real PocketBase package", async t => {
  for (const [mode, action, observed] of [
    ["correct rendering"],
    ["glyph-only button", "assert-text", ""],
    ["wrong background", "assert-color", "rgb(90, 90, 94)"],
    ["missing chip", "assert-color", { visibleTargets: 0 }],
    ["invisible chip", "assert-color", { visibleTargets: 0 }],
    ["zero-size chip", "assert-color", { visibleTargets: 0 }],
    ["different row", "assert-color", { visibleTargets: 0 }],
    ["renamed chip", "assert-color", { visibleTargets: 0 }],
    ["duplicate chip", "assert-color", { visibleTargets: 2 }],
  ]) {
    await t.test(mode, async t => {
      const { generate } = await generationFixture(t);
      const result = await generate({
        specPath, runnerPath: undefined, maxRepairs: 0,
        builder: builder(mode), verificationPlanner: { plan: () => plan() },
      });
      assert.equal(result.status, action ? "failed" : "passed", result.message ?? result.verification?.stderr);
      assert.ok(result.verification?.scenarios, result.message ?? result.verification?.stderr);
      assert.equal(result.checks.digest, result.verification.checkDigest);
      const [labelResult, chipResult] = result.verification.scenarios.map(scenario => scenario.steps.at(-1));
      assert.deepEqual(labelResult.row, row);
      assert.deepEqual(chipResult.row, row);
      assert.equal(labelResult.target, "Delete");
      assert.equal(chipResult.target, "Color chip");
      assert.equal(labelResult.expected, "Delete");
      assert.equal(chipResult.expected, "rgb(28, 28, 30)");
      if (action) {
        assert.equal(result.revisionId, undefined);
        const failed = action === "assert-text" ? labelResult : chipResult;
        const passed = action === "assert-text" ? chipResult : labelResult;
        assert.equal(failed.action, action);
        assert.equal(failed.status, "failed");
        assert.deepEqual(failed.observed, observed);
        assert.equal(passed.status, "passed");
      } else {
        assert.ok(result.revisionId);
        assert.equal(chipResult.observed, "rgb(28, 28, 30)");
        assert.equal(labelResult.observed, "Delete");
      }
    });
  }
});
