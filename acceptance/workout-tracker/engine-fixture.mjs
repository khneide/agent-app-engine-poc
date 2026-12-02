import { execFile } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../../engine/cli.mjs", import.meta.url));
const example = new URL("../../examples/workout-tracker/", import.meta.url);
const reference = fileURLToPath(new URL("reference", example));
const spec = fileURLToPath(new URL("openspec/specs/workout-tracking/spec.md", example));
const runner = fileURLToPath(new URL("./check", import.meta.url));

export async function workoutFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "workout-engine-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const candidateDir = join(root, "candidate");
  const referenceData = join(reference, "pb_data");
  await cp(reference, candidateDir, { recursive: true, filter: source => source !== referenceData });

  function command(name, ...args) {
    return exec(process.execPath, [cli, name, "--state-dir", stateDir, ...args], { cwd: root });
  }

  function build() {
    return command("build", "--spec", spec, "--package", candidateDir, "--runner", runner);
  }

  return { root, stateDir, candidateDir, build, command };
}
