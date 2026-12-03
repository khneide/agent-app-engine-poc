import assert from "node:assert/strict";
import { link, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createBuilderWorkspace } from "./builder-workspace.mjs";

test("builder file tools expose declared inputs and an initially empty, confined source", async t => {
  const root = await mkdtemp(join(tmpdir(), "builder-workspace-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const buildDir = join(root, "build");
  await mkdir(buildDir);
  const spec = "# Accepted document\n";
  await writeFile(join(buildDir, "spec.md"), spec);
  const privateNames = ["reference.txt", "check-runner.txt", "model-credentials.txt", "build.json"];
  for (const name of privateNames) await writeFile(join(buildDir, name), name);

  const workspace = await createBuilderWorkspace({ buildDir });
  assert.deepEqual(await workspace.listSource(), []);
  assert.equal(await workspace.readInput("spec.md"), spec);
  assert.match(await workspace.readInput("package-contract.md"), /healthz/);
  for (const skill of workspace.inputs.skills) {
    assert.match(skill.revision, /^[0-9a-f]{40}$/);
    assert.ok(workspace.listInputs().includes(skill.path));
    assert.ok((await workspace.readInput(skill.path)).length > 0);
  }

  for (const name of ["spec.md", ...privateNames]) {
    if (name !== "spec.md") await assert.rejects(workspace.readInput(name), /declared builder input/);
    await assert.rejects(workspace.readSource(join(buildDir, name)), /relative file path/);
    await assert.rejects(workspace.writeSource(`../../${name}`, "modified"), /relative file path/);
    await assert.rejects(workspace.replaceSource(`../../${name}`, name, "modified"), /relative file path/);
    await assert.rejects(workspace.deleteSource(join(buildDir, name)), /relative file path/);
    await assert.rejects(workspace.deleteSource(`../../${name}`), /relative file path/);
  }
  await symlink(join(buildDir, "check-runner.txt"), join(workspace.sourceDir, "linked.txt"));
  await assert.rejects(workspace.readSource("linked.txt"), { code: "ELOOP" });
  await assert.rejects(workspace.writeSource("linked.txt", "modified"), /regular file/);
  await assert.rejects(workspace.replaceSource("linked.txt", "check-runner.txt", "modified"), { code: "ELOOP" });
  await assert.rejects(workspace.deleteSource("linked.txt"), /regular file/);
  await symlink(buildDir, join(workspace.sourceDir, "linked-dir"));
  await assert.rejects(workspace.writeSource("linked-dir/build.json", "modified"), /ordinary directories/);
  await assert.rejects(workspace.replaceSource("linked-dir/build.json", "build.json", "modified"), /ordinary directories/);
  await assert.rejects(workspace.deleteSource("linked-dir/build.json"), /ordinary directories/);
  const reserved = "pb_hooks/000-engine-local.pb.js";
  for (const path of [reserved, reserved.toUpperCase(), reserved + "/nested.js", "pb_hooks"]) {
    await assert.rejects(workspace.writeSource(path, "conflicting source"), /engine provides/);
    await assert.rejects(workspace.replaceSource(path, "source", "modified"), /engine provides/);
  }

  await workspace.writeSource("pb_hooks/main.pb.js", "new source");
  assert.deepEqual(await workspace.listSource(), ["pb_hooks/main.pb.js"]);
  await assert.rejects(workspace.replaceSource("pb_hooks/main.pb.js", "", "modified"), /nonempty old text/);
  await assert.rejects(workspace.replaceSource("pb_hooks/main.pb.js", "missing", "modified"), /match exactly once/);
  await Promise.all([
    workspace.replaceSource("pb_hooks/main.pb.js", "new", "updated"),
    workspace.replaceSource("pb_hooks/main.pb.js", "source", "$& literal"),
  ]);
  assert.equal(await workspace.readSource("pb_hooks/main.pb.js"), "updated $& literal");
  await workspace.writeSource("pb_hooks/main.pb.js", "aaa");
  await assert.rejects(workspace.replaceSource("pb_hooks/main.pb.js", "aa", "modified"), /match exactly once/);
  assert.equal(await workspace.readSource("pb_hooks/main.pb.js"), "aaa");
  await assert.rejects(workspace.deleteSource("pb_hooks"), /regular file/);
  const hardLink = join(workspace.sourceDir, "pb_hooks", "linked.js");
  await link(join(buildDir, "model-credentials.txt"), hardLink);
  await assert.rejects(workspace.replaceSource("pb_hooks/linked.js", "model-credentials.txt", "modified"), /regular file without links/);
  await assert.rejects(workspace.deleteSource("pb_hooks/linked.js"), /regular file without links/);
  assert.equal(await readFile(hardLink, "utf8"), "model-credentials.txt");
  await workspace.deleteSource("pb_hooks/main.pb.js");
  await assert.rejects(workspace.readSource("pb_hooks/main.pb.js"), { code: "ENOENT" });
  assert.deepEqual(await workspace.listSource(), ["pb_hooks/linked.js"]);
  assert.equal(await readFile(join(buildDir, "spec.md"), "utf8"), spec);
  for (const name of privateNames) assert.equal(await readFile(join(buildDir, name), "utf8"), name);
});
