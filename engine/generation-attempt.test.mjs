import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAttemptVerifier } from "./generation-attempt.mjs";
import { digestPackage } from "./package.mjs";
import { assembleGeneratedPackage, prepareRuntimeAssets } from "./prepare.mjs";

async function writeSource(directory, revision) {
  const hooks = join(directory, "pb_hooks");
  const migrations = join(directory, "pb_migrations");
  await mkdir(hooks, { recursive: true });
  await mkdir(migrations);
  await writeFile(join(migrations, "1796169600_create_notes.js"), `
migrate(app => {
  app.save(new Collection({
    type: "base",
    name: "notes",
    fields: [{ name: "text", type: "text", required: true }],
  }));
}, app => app.delete(app.findCollectionByNameOrId("notes")));
`);
  await writeFile(join(hooks, "notes.pb.js"), `
routerAdd("GET", "/healthz", event => event.noContent(200));
routerAdd("POST", "/notes", event => {
  const note = new Record(event.app.findCollectionByNameOrId("notes"));
  note.set("text", "written under the base revision");
  event.app.save(note);
  return event.noContent(204);
});
routerAdd("GET", "/notes", event => event.json(200, {
  revision: ${JSON.stringify(revision)},
  texts: event.app.findAllRecords("notes").map(note => note.getString("text")),
}));
`);
}

test("update verification runs both packages against disposable records and retains the checked base digest", {
  skip: process.platform !== "darwin",
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "update-verification-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const baseSource = join(dir, "base-source");
  const sourceDir = join(dir, "candidate-source");
  const basePackageDir = join(dir, "base-package");
  const buildDir = join(dir, "build");
  const runnerPath = join(dir, "runner");
  const assetDir = join(dir, "assets");
  const changeBase = join(dir, "change-base");
  const runtime = new URL("./runtime.mjs", import.meta.url);
  await writeSource(baseSource, "base");
  await writeSource(sourceDir, "candidate");
  await prepareRuntimeAssets({ assetDir });
  await assembleGeneratedPackage({ sourceDir: baseSource, packageDir: basePackageDir, assetDir });
  const basePackageDigest = await digestPackage(basePackageDir);
  await writeFile(runnerPath, `#!/bin/sh
exec "${process.execPath}" --input-type=module - "$@" <<'RUNNER'
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchPackage } from ${JSON.stringify(runtime.href)};

const [packageFlag, packageDir, baseFlag, basePackageDir, ...rest] = process.argv.slice(2);
assert.equal(packageFlag, "--package");
assert.equal(baseFlag, "--base-package");
assert.deepEqual(rest, []);
assert.notEqual(packageDir, basePackageDir);
assert.equal(process.env.APP_ENGINE_CANDIDATE_LAUNCHER, join(packageDir, "start"));
assert.equal(process.env.APP_ENGINE_BASE_LAUNCHER, join(basePackageDir, "start"));
const dataDir = await mkdtemp(join(tmpdir(), "notes-"));
await writeFile(${JSON.stringify(join(dir, "runner-data"))}, dataDir);

const base = await launchPackage({ packageDir: basePackageDir, dataDir });
try {
  await base.ready();
  const response = await fetch(base.baseURL + "/notes");
  assert.deepEqual(await response.json(), { revision: "base", texts: [] });
  const saved = await fetch(base.baseURL + "/notes", { method: "POST" });
  assert.equal(saved.status, 204);
} finally {
  await base.stop();
}

const candidate = await launchPackage({ packageDir, dataDir, port: base.port });
try {
  await candidate.ready();
  const response = await fetch(candidate.baseURL + "/notes");
  assert.deepEqual(await response.json(), {
    revision: "candidate",
    texts: ["written under the base revision"],
  });
} finally {
  await candidate.stop();
}
if (existsSync(${JSON.stringify(changeBase)})) {
  await writeFile(${JSON.stringify(join(basePackageDir, "changed"))}, "digest mismatch");
}
console.log("PASS upgrade sees the base record");
RUNNER
`, { mode: 0o700 });

  const check = createAttemptVerifier({ buildDir, runnerPath });
  const result = await check({ number: 1, sourceDir, basePackageDir, basePackageDigest });
  assert.equal(result.candidate.status, "passed", JSON.stringify(result.candidate));
  assert.match(result.candidate.verification.stdout, /PASS upgrade sees the base record/);
  assert.equal(result.attempt.basePackageDigest, basePackageDigest);
  const retainedAttempt = JSON.parse(await readFile(join(buildDir, result.attempt.result), "utf8"));
  assert.equal(retainedAttempt.basePackageDigest, basePackageDigest);
  const dataDir = await readFile(join(dir, "runner-data"), "utf8");
  await assert.rejects(readFile(join(dataDir, "data.db")), { code: "ENOENT" });

  await writeFile(changeBase, "");
  const changedDuring = await check({ number: 2, sourceDir, basePackageDir, basePackageDigest });
  assert.equal(changedDuring.candidate.status, "failed");
  assert.equal(changedDuring.candidate.verification.exitCode, 0);
  assert.match(changedDuring.candidate.message, /base package differs from its published digest/);
  assert.equal(changedDuring.attempt.infrastructure, true);
  assert.equal(changedDuring.attempt.basePackageDigest, undefined);
  const secondDataDir = await readFile(join(dir, "runner-data"), "utf8");
  assert.notEqual(secondDataDir, dataDir);

  const changedBefore = await check({ number: 3, sourceDir, basePackageDir, basePackageDigest });
  assert.equal(changedBefore.candidate.status, "failed");
  assert.match(changedBefore.candidate.message, /base package differs from its published digest/);
  assert.equal(changedBefore.attempt.infrastructure, true);
  assert.equal(await readFile(join(dir, "runner-data"), "utf8"), secondDataDir);
});
