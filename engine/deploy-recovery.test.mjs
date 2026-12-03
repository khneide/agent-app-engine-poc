import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hasPendingUpdate, preserveAppData, recoverAppUpdate } from "./deploy-recovery.mjs";

async function fixture(t) {
  const appDir = await mkdtemp(join(tmpdir(), "engine-update-recovery-"));
  t.after(() => rm(appDir, { recursive: true, force: true }));
  const data = join(appDir, "data");
  await mkdir(join(data, "pb_data"), { recursive: true });
  await writeFile(join(data, "record"), "base");
  await writeFile(join(data, "pb_data", "attachment"), "original");
  return { appDir, data };
}

test("rollback restores the full data tree after the candidate writes", async t => {
  const { appDir, data } = await fixture(t);
  const journal = await preserveAppData(appDir, "base", "child");
  await writeFile(join(data, "record"), "updated");
  await rm(join(data, "pb_data"), { recursive: true });
  await writeFile(join(data, "new-record"), "candidate-only");

  await recoverAppUpdate(appDir, "base");
  assert.equal(await readFile(join(data, "record"), "utf8"), "base");
  assert.equal(await readFile(join(data, "pb_data", "attachment"), "utf8"), "original");
  await assert.rejects(readFile(join(data, "new-record")), { code: "ENOENT" });
  await assert.rejects(readFile(join(journal, "revisions.json")), { code: "ENOENT" });
});

for (const restored of [false, true]) {
  test(`recovery resumes after moving ${restored ? "the backup into place" : "the candidate data aside"}`, async t => {
    const { appDir, data } = await fixture(t);
    const journal = await preserveAppData(appDir, "base", "child");
    await writeFile(join(data, "record"), "updated");
    const restoring = join(journal, "restoring");
    await mkdir(restoring);
    await rename(data, join(restoring, "replaced"));
    if (restored) await rename(join(journal, "backup"), data);

    await recoverAppUpdate(appDir, "base");
    assert.equal(await readFile(join(data, "record"), "utf8"), "base");
    assert.equal(await hasPendingUpdate(appDir), false);
  });
}

test("recovery retains migrated data once the child revision is committed", async t => {
  const { appDir, data } = await fixture(t);
  await preserveAppData(appDir, "base", "child");
  await writeFile(join(data, "record"), "updated");

  await recoverAppUpdate(appDir, "child");
  assert.equal(await readFile(join(data, "record"), "utf8"), "updated");
  assert.equal(await hasPendingUpdate(appDir), false);
});

test("recovery clears an incomplete copy but refuses a journal with unrelated revisions", async t => {
  const { appDir, data } = await fixture(t);
  await mkdir(join(appDir, ".update-preparing"));
  assert.equal(await hasPendingUpdate(appDir), true);
  await recoverAppUpdate(appDir, "base");
  assert.equal(await hasPendingUpdate(appDir), false);
  await preserveAppData(appDir, "base", "child");

  await assert.rejects(recoverAppUpdate(appDir, "unrelated"), /does not match the update journal/);
  assert.equal(await readFile(join(data, "record"), "utf8"), "base");
  assert.equal(await hasPendingUpdate(appDir), true);
});

test("preparation rejects linked data before publishing a backup", async t => {
  const { appDir, data } = await fixture(t);
  await symlink(join(data, "record"), join(data, "linked"));
  await assert.rejects(preserveAppData(appDir, "base", "child"), /Use regular files and directories/);
  assert.equal(await hasPendingUpdate(appDir), false);
  assert.equal(await readFile(join(data, "record"), "utf8"), "base");
});
