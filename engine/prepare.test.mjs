import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assembleGeneratedPackage, packageContract, prepareRuntimeAssets, stackSkills } from "./prepare.mjs";
import { launchPackage } from "./runtime.mjs";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("generated source and pinned assets produce an independently runnable package", async t => {
  const root = await mkdtemp(join(tmpdir(), "engine-prepare-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDir = join(root, "source");
  const assetDir = join(root, "assets");
  const packageDir = join(root, "package");
  const dataDir = join(root, "data");
  const options = { sourceDir, packageDir, assetDir };

  await mkdir(join(sourceDir, "pb_hooks"), { recursive: true });
  await mkdir(join(sourceDir, "pb_public"));
  await mkdir(join(sourceDir, "pb_migrations"));
  const html = "<!doctype html><title>Entries</title><h1>Entries</h1>";
  await writeFile(join(sourceDir, "pb_public", "home.html"), html);
  await writeFile(join(sourceDir, "pb_hooks", "helpers.js"), `
module.exports.readHome = () => toString($os.readFile(__hooks + "/../pb_public/home.html"));
`);
  await writeFile(join(sourceDir, "pb_hooks", "main.pb.js"), `
routerAdd("GET", "/{$}", (event) => {
    return event.html(200, require(__hooks + "/helpers.js").readHome());
});
routerAdd("GET", "/healthz", (event) => {
    const collection = event.app.findCollectionByNameOrId("entries");
    const status = collection.fields.getByName("status");
    return event.json(200, { collection: collection.name, values: status.values, maxSelect: status.maxSelect });
});
routerAdd("POST", "/entries/preview", (event) => {
    const collection = event.app.findCollectionByNameOrId("entries");
    const blank = new Record(collection);
    blank.set("amount", null);
    return event.json(200, {
        entry: event.requestInfo().body,
        mode: event.request.header.get("X-Entry-Mode"),
        label: event.request.url.query().get("label"),
        missingAmount: new Record(collection).get("amount"),
        nullAmount: blank.get("amount"),
    });
});
routerAdd("POST", "/entries/ack", (event) => event.noContent(202));
routerAdd("GET", "/entries/ack", (event) => {
    event.response.header().set("Allow", "POST");
    event.response.header().set("X-Request-Host", event.request.host);
    return event.noContent(405);
});
`);
  await writeFile(join(sourceDir, "pb_migrations", "1796169600_entries.js"), `
migrate((app) => {
    app.save(new Collection({
        type: "base",
        name: "entries",
        createRule: "",
        viewRule: "",
        fields: [
            { name: "status", type: "select", values: ["pending", "done"], maxSelect: 1 },
            { name: "amount", type: "number" },
            { name: "optionalFlag", type: "bool" },
            { name: "requiredFlag", type: "bool", required: true },
        ],
    }));
}, (app) => {
    app.delete(app.findCollectionByNameOrId("entries"));
});
`);

  const metadata = await prepareRuntimeAssets({ assetDir });
  assert.equal(metadata.pocketbase.version, "0.40.6");
  assert.equal(metadata.htmx.version, "4.0.2");
  assert.match(metadata.pocketbase.archiveSha256, /^[a-f0-9]{64}$/);
  for (const skill of stackSkills) {
    assert.match(skill.revision, /^[a-f0-9]{40}$/);
    if (skill.name.startsWith("htmx-")) assert.equal(skill.version, metadata.htmx.version);
  }
  assert.ok(packageContract.includes(metadata.pocketbase.version));
  assert.ok(packageContract.includes(metadata.htmx.version));

  // The source can supply hooks and static assets without replacing the runtime.
  const reserved = join(sourceDir, "pb_hooks", "000-engine-local.pb.js");
  await writeFile(reserved, "// Intentional collision");
  await assert.rejects(assembleGeneratedPackage(options), /engine-provided file pb_hooks\/000-engine-local\.pb\.js/);
  await rm(reserved);
  await assembleGeneratedPackage(options);
  await rm(sourceDir, { recursive: true });
  await rm(assetDir, { recursive: true });

  const { provisionedFiles, ...manifest } = metadata;
  assert.deepEqual(JSON.parse(await readFile(join(packageDir, "runtime", "manifest.json"), "utf8")), manifest);
  assert.ok(provisionedFiles.includes("pb_hooks/000-engine-local.pb.js"));
  const binary = join(packageDir, "runtime", "pocketbase");
  assert.equal(sha256(await readFile(binary)), metadata.pocketbase.binarySha256);
  assert.match(execFileSync(binary, ["--version"], { encoding: "utf8" }), /0\.40\.6/);
  assert.equal(sha256(await readFile(join(packageDir, "runtime", "LICENSE.md"))), metadata.pocketbase.licenseSha256);

  const app = await launchPackage({ packageDir, dataDir });
  t.after(() => app.stop());
  await app.ready();
  const health = await fetch(app.baseURL + "/healthz");
  assert.deepEqual(await health.json(), { collection: "entries", values: ["pending", "done"], maxSelect: 1 });
  const home = await fetch(app.baseURL + "/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type"), /^text\/html\b/);
  assert.equal(await home.text(), html);
  const entry = { status: "pending", metadata: { priority: 2 } };
  const preview = await fetch(app.baseURL + "/entries/preview?label=sample%20entry", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Entry-Mode": "draft" },
    body: JSON.stringify(entry),
  });
  assert.equal(preview.status, 200);
  assert.deepEqual(await preview.json(), { entry, mode: "draft", label: "sample entry", missingAmount: 0, nullAmount: 0 });
  const zero = await fetch(app.baseURL + "/entries/preview", {
    method: "POST", body: new URLSearchParams({ amount: "0" }),
  });
  assert.equal(zero.status, 200);
  assert.deepEqual((await zero.json()).entry, { amount: 0 });
  const entriesURL = app.baseURL + "/api/collections/entries/records";
  const jsonPost = { method: "POST", headers: { "Content-Type": "application/json" } };
  const rejected = await fetch(entriesURL, {
    ...jsonPost, body: JSON.stringify({ optionalFlag: false, requiredFlag: false }),
  });
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).data.requiredFlag.code, "validation_required");
  const accepted = await fetch(entriesURL, {
    ...jsonPost, body: JSON.stringify({ optionalFlag: false, requiredFlag: true }),
  });
  assert.equal(accepted.status, 200);
  const { id } = await accepted.json();
  const saved = await fetch(entriesURL + "/" + id);
  assert.equal(saved.status, 200);
  const { optionalFlag, requiredFlag } = await saved.json();
  assert.equal(optionalFlag, false);
  assert.equal(requiredFlag, true);
  const acknowledged = await fetch(app.baseURL + "/entries/ack", { method: "POST" });
  assert.equal(acknowledged.status, 202);
  assert.equal(await acknowledged.text(), "");
  const methodNotAllowed = await fetch(app.baseURL + "/entries/ack");
  assert.equal(methodNotAllowed.status, 405);
  assert.equal(methodNotAllowed.headers.get("allow"), "POST");
  assert.equal(methodNotAllowed.headers.get("x-request-host"), new URL(app.baseURL).host);
  assert.equal(await methodNotAllowed.text(), "");
  const response = await fetch(app.baseURL + "/htmx.min.js");
  assert.equal(response.status, 200);
  const htmx = await response.text();
  assert.match(htmx, /4\.0\.2/);
  assert.equal(sha256(htmx), metadata.htmx.sha256);
  const types = await readFile(join(dataDir, "types.d.ts"), "utf8");
  assert.match(types, /declare function routerAdd\(/);
  assert.match(types, /declare function migrate\(/);
  assert.match(types, /declare class Collection\b/);
  assert.match(types, /declare class SelectField\b/);
  await app.stop();

  if (process.platform === "darwin") {
    const isolatedDataDir = join(root, "isolated-data");
    await mkdir(isolatedDataDir);
    const isolated = await launchPackage({ packageDir, dataDir: isolatedDataDir, isolated: true });
    try {
      await isolated.ready();
      const response = await fetch(isolated.baseURL + "/htmx.min.js", {
        headers: { "Accept-Encoding": "identity" },
      });
      assert.equal(response.status, 200);
      const expected = await readFile(join(packageDir, "pb_public", "htmx.min.js"));
      assert.equal(response.headers.get("content-length"), String(expected.length));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
    } finally {
      await isolated.stop();
    }
  }
});
