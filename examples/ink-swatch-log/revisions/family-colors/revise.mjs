import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { revisePackage } from "../../../../engine/generate.mjs";

const [stateDir, baseRevisionId, ...extra] = process.argv.slice(2);
if (!stateDir || !baseRevisionId || extra.length) {
  console.error("Usage: node examples/ink-swatch-log/revisions/family-colors/revise.mjs <state-dir> <base-revision>");
  process.exit(2);
}

const colorHelper = "pb_hooks/family-colors-v1.js";
const migration = "pb_migrations/1000000003_assign_swatch_family_colors.js";
const page = "pb_hooks/swatches-page.pb.js";

const result = await revisePackage({
  stateDir,
  baseRevisionId,
  specPath: fileURLToPath(new URL("./openspec/specs/ink-swatch-log/spec.md", import.meta.url)),
  runnerPath: fileURLToPath(new URL("../../../../acceptance/ink-swatch-log/check-family-colors", import.meta.url)),
  maxRepairs: 0,
  builder: {
    identity: { provider: "scripted", model: "ink-swatch-family-colors" },
    async plan() {
      return {
        design: "Reserve colors for normalized unlisted families in the same transaction as an append. Use the stored assignments for the browser listing.",
        tasks: ["Backfill distinct assignments for earlier families.", "Assign colors during addSwatch and explain exhaustion in the browser."],
        interfaceChanges: "Browser names for different unlisted families use distinct assigned colors within capacity. The MCP operations and payloads stay the same.",
        migration: "Add a private family color collection and reserve colors for earlier unlisted families in normalized name order. Existing swatches are preserved.",
      };
    },
    async implement({ workspace }) {
      for (const file of [colorHelper, migration]) {
        await workspace.writeSource(file, await readFile(new URL(file, import.meta.url), "utf8"));
      }
      await workspace.replaceSource("pb_hooks/mcp.pb.js", "                    txApp.save(record);",
        `                    const { assignFamilyColors } = require(__hooks + "/family-colors-v1.js");
                    assignFamilyColors(txApp, [colorFamily]);
                    txApp.save(record);`);
      await workspace.replaceSource(page,
        '    const { familyColor } = require(__hooks + "/helpers.js");',
        '    const { familyColor, loadFamilyColors, unassignedColor } = require(__hooks + "/family-colors-v1.js");');
      await workspace.replaceSource(page, '    const records = app.findAllRecords("swatches");',
        '    const records = app.findAllRecords("swatches");\n    const colors = loadFamilyColors(app);');
      await workspace.replaceSource(page, '        colorFamily: String(r.get("color_family") || ""),',
        '        colorFamily: String(r.get("color_family") || ""),\n        color: familyColor(colors, r.getString("color_family")),');
      await workspace.replaceSource(page, '            const color = escapeHtml(familyColor(item.colorFamily));',
        '            const color = escapeHtml(item.color ?? unassignedColor);');
      await workspace.replaceSource(page, '        "<h1>Ink Swatch Log</h1>\\n" +',
        `        "<h1>Ink Swatch Log</h1>\\n" +
        (items.some(item => item.color === undefined)
            ? '<p>The family color palette is full. Unassigned ink names use neutral text.</p>\\n'
            : "") +`);
      await workspace.deleteSource("pb_hooks/helpers.js");
    },
  },
});
console.log(JSON.stringify(result, null, 2));
if (result.status !== "passed") process.exitCode = 1;
