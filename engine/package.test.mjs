import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { snapshotPackage } from "./package.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "engine-package-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "candidate");
  const build = join(root, "build");
  mkdirSync(source);
  mkdirSync(build);
  return { root, source, destination: join(build, "package") };
}

test("a snapshot preserves package bytes and lets its launcher write to external storage after the source is removed", async t => {
  const { root, source, destination } = fixture(t);
  const storage = join(root, "app-data");
  const launcher = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const [portFlag, port, dataFlag, data] = process.argv.slice(2);
if (portFlag !== "--port" || port !== "8090" || dataFlag !== "--data-dir") process.exit(1);
writeFileSync(join(data, "record"), readFileSync(join(__dirname, "assets", "contents")));
`;
  const contents = Buffer.from([0x00, 0x12, 0xf8, 0xff]);

  mkdirSync(storage);
  mkdirSync(join(source, "pb_data"));
  mkdirSync(join(source, "assets", "pb_data"), { recursive: true });
  writeFileSync(join(source, "assets", "contents"), contents);
  writeFileSync(join(source, "assets", "pb_data", "help.txt"), "App asset");
  writeFileSync(join(source, "pb_data", "data.db"), "Local records");
  writeFileSync(join(source, "start"), launcher);
  chmodSync(join(source, "start"), 0o751);

  assert.equal(await snapshotPackage(source, destination), destination);
  writeFileSync(join(source, "assets", "contents"), "Changed after snapshot");
  rmSync(source, { recursive: true });

  assert.equal(statSync(join(destination, "start")).mode & 0o777, 0o751);
  assert.equal(readFileSync(join(destination, "start"), "utf8"), launcher);
  assert.equal(readFileSync(join(destination, "assets", "pb_data", "help.txt"), "utf8"), "App asset");
  assert.equal(existsSync(join(destination, "pb_data")), false);
  execFileSync(join(destination, "start"), ["--port", "8090", "--data-dir", storage], { cwd: root, timeout: 5000 });
  assert.deepEqual(readFileSync(join(storage, "record")), contents);
  assert.equal(existsSync(join(destination, "record")), false);
});

test("a snapshot rejects a symbolic link and removes the incomplete copy", async t => {
  const { root, source, destination } = fixture(t);
  const external = join(root, "external");
  writeFileSync(external, "Outside the package");
  symlinkSync(external, join(source, "launcher-link"));

  await assert.rejects(snapshotPackage(source, destination), /launcher-link.*symbolic link/);
  assert.equal(existsSync(destination), false);
  assert.equal(readFileSync(external, "utf8"), "Outside the package");
});

test("a snapshot cannot be written inside the candidate or into an existing destination", async t => {
  const { root, source, destination } = fixture(t);
  const alias = join(root, "candidate-alias");
  symlinkSync(source, alias);

  await assert.rejects(snapshotPackage(source, join(alias, "copy")), { code: "ERR_FS_CP_EINVAL" });
  assert.equal(existsSync(join(source, "copy")), false);

  mkdirSync(destination);
  writeFileSync(join(destination, "existing"), "Preserved");
  await assert.rejects(snapshotPackage(source, destination), { code: "EEXIST" });
  assert.equal(readFileSync(join(destination, "existing"), "utf8"), "Preserved");
});
