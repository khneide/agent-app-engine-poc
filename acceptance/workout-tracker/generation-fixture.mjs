import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { generatePackage } from "../../engine/generate.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../../engine/cli.mjs", import.meta.url));
const example = new URL("../../examples/workout-tracker/", import.meta.url);
const reference = fileURLToPath(new URL("reference", example));
const specPath = fileURLToPath(new URL("openspec/specs/workout-tracking/spec.md", example));
const runnerPath = fileURLToPath(new URL("./check", import.meta.url));

// The deterministic builder uses only app source from the fixture. The engine
// still prepares the runtime, constructs the package, and checks it normally.
export async function writeWorkoutSource(workspace) {
  async function writeDirectory(directory) {
    for (const entry of await readdir(join(reference, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) await writeDirectory(path);
      else if (entry.isFile() && path !== "pb_public/htmx.min.js") {
        await workspace.writeSource(path, await readFile(join(reference, path), "utf8"));
      }
    }
  }
  for (const directory of ["pb_hooks", "pb_migrations", "pb_public"]) await writeDirectory(directory);
}

// The scripted revision edits the same source that produced the base.
export async function addWorkoutBreakdown(workspace) {
  await workspace.replaceSource("pb_hooks/workouts.js",
    '    return { entries, sunday, workingSets: entries.filter(entry => entry.setType === "working").length };',
    `    let workingSets = 0;
    const workingSetsByExercise = Object.create(null);
    for (const { exercise, setType } of entries) {
        if (setType === "working") {
            workingSets += 1;
            workingSetsByExercise[exercise] = (workingSetsByExercise[exercise] ?? 0) + 1;
        }
    }
    return { entries, sunday, workingSets, workingSetsByExercise };`);
  await workspace.replaceSource("pb_hooks/mcp.js",
    '        properties: { workingSets: { type: "integer", minimum: 0 } },\n        required: ["workingSets"],',
    `        properties: {
            workingSets: { type: "integer", minimum: 0 },
            workingSetsByExercise: { type: "object", additionalProperties: { type: "integer", minimum: 1 } },
        },
        required: ["workingSets", "workingSetsByExercise"],`);
  await workspace.replaceSource("pb_hooks/mcp.js",
    "            const { workingSets } = workouts.weeklyReport(event.app, args.weekStarting);\n            const totals = { workingSets };",
    "            const { workingSets, workingSetsByExercise } = workouts.weeklyReport(event.app, args.weekStarting);\n            const totals = { workingSets, workingSetsByExercise };");
  await workspace.replaceSource("pb_hooks/views/workout.html", "        {{if .report.entries}}", `        <table aria-label="Working sets by exercise">
            <thead><tr><th scope="col">Exercise</th><th scope="col">Working sets</th></tr></thead>
            <tbody>
                {{range $exercise, $count := .report.workingSetsByExercise}}
                <tr><td>{{$exercise}}</td><td>{{$count}}</td></tr>
                {{end}}
            </tbody>
        </table>
        {{if .report.entries}}`);
}

export async function generationFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "workout-generation-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");

  function command(name, ...args) {
    return exec(process.execPath, [cli, name, "--state-dir", stateDir, ...args], { cwd: root });
  }

  function generate(options) {
    return generatePackage({ stateDir, specPath, runnerPath, ...options });
  }

  return { root, stateDir, runnerPath, generate, command };
}
