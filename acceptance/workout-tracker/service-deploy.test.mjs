import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildDirectory, resolveRevision, writeBuildRecord } from "../../engine/build.mjs";
import { deployRevision } from "../../engine/deploy.mjs";
import { workoutFixture } from "./engine-fixture.mjs";
import { installMigrationFixture } from "./migration-fixture.mjs";
import { expectHistory, expectMcpTotal, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

const cli = fileURLToPath(new URL("../../engine/cli.mjs", import.meta.url));
const original = [["2026-12-01", "migration squat", "5", "working", "60 kg"]];
const changed = [["2026-12-01", "migration squat", "6", "working", "60 kg"]];

async function launchService(cleanups, { stateDir, root }, port = "0") {
  const child = spawn(process.execPath, [cli, "serve", "--state-dir", stateDir, "--port", port], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(child, "exit");
  const output = createInterface({ input: child.stdout });
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const client = new Client({ name: "managed-workout-test", version: "1.0.0" });
  let stopped;
  function close() {
    stopped ??= (async () => {
      try {
        await client.close();
      } finally {
        child.kill("SIGTERM");
        const outcome = await Promise.race([exited, delay(10_000, null, { ref: false })]);
        if (!outcome) {
          child.kill("SIGKILL");
          await exited;
          assert.fail(`Service did not shut down gracefully. ${errors}`);
        }
        assert.deepEqual(outcome, [0, null], errors);
      }
    })();
    return stopped;
  }
  cleanups.push(close);
  const ready = await Promise.race([
    once(output, "line").then(([line]) => JSON.parse(line)),
    exited.then(() => assert.fail(`Service exited during startup. ${errors}`)),
    delay(15_000, null, { ref: false }).then(() => assert.fail(`Service did not start. ${errors}`)),
  ]);
  assert.equal(ready.status, "ready");
  await client.connect(new StreamableHTTPClientTransport(new URL(ready.url)));

  return {
    close, port: new URL(ready.url).port,
    async call(name, args = {}) {
      const response = await client.callTool({ name, arguments: args });
      assert.ok(response.structuredContent, JSON.stringify(response));
      return response.structuredContent;
    },
  };
}

function serviceCleanups(t) {
  const cleanups = [];
  t.after(async () => {
    await Promise.all(cleanups.map(close => close()));
  });
  return cleanups;
}

async function publish(fixture, baseRevisionId) {
  const result = JSON.parse((await fixture.build()).stdout);
  assert.equal(result.status, "passed");
  if (baseRevisionId) {
    // The fixture isolates deployment behavior using an independently exercised package.
    await writeBuildRecord(buildDirectory(fixture.stateDir, result.buildId), { ...result, baseRevisionId });
  }
  return result;
}

async function checkRecord(app, rows, phase) {
  assert.equal(app.availability, "ready", JSON.stringify(app));
  await inBrowser(app.browserURL, phase, async page => {
    await viewWeek(page, week);
    await expectHistory(page, week, rows);
  });
  await expectMcpTotal(app.browserURL, week, rows.length, phase);
}

test("the MCP service owns deployments and reopens the committed revisions on graceful restart", async t => {
  const cleanups = serviceCleanups(t);
  const fixture = await workoutFixture(t);
  const { stateDir, candidateDir } = fixture;
  const base = await publish(fixture);
  await installMigrationFixture(candidateDir);
  const child = await publish(fixture, base.revisionId);
  let service = await launchService(cleanups, fixture);
  assert.deepEqual(await service.call("list_apps"), { apps: [] });

  const alpha = { appId: "alpha", name: "Alpha training", revisionId: base.revisionId };
  const beta = { appId: "beta", name: "Beta training", revisionId: base.revisionId };
  await assert.rejects(access(join(stateDir, "apps", "alpha")), { code: "ENOENT" });
  const first = await service.call("deploy_app", alpha);
  assert.equal(first.status, "ready", JSON.stringify(first));
  assert.equal(first.name, alpha.name);
  assert.equal(first.buildId, base.buildId);
  assert.deepEqual(first.surfaces, { browser: { path: "/" }, mcp: { path: "/mcp" } });
  const firstGuard = join(stateDir, "apps", "alpha", ".running");
  const firstStarted = (await stat(firstGuard)).birthtimeMs;
  await checkRecord(first, [], "new deployment");
  await inBrowser(first.browserURL, "log a set under alpha", page => logSets(page, original));
  assert.deepEqual(await service.call("deploy_app", { ...alpha, name: "Ignored after creation" }), first);
  assert.equal((await stat(firstGuard)).birthtimeMs, firstStarted);
  const second = await service.call("deploy_app", beta);
  assert.notEqual(second.browserURL, first.browserURL);
  await checkRecord(second, [], "isolated deployment");
  await inBrowser(second.browserURL, "log a set under beta", page => logSets(page, original));

  const update = { appId: alpha.appId, revisionId: child.revisionId, expectedBase: base.revisionId };
  const [left, right] = await Promise.all([service.call("deploy_app", update), service.call("deploy_app", update)]);
  const winner = [left, right].find(result => result.status === "ready");
  const stale = [left, right].find(result => result.status === "conflict");
  assert.ok(winner, JSON.stringify([left, right]));
  assert.ok(stale, JSON.stringify([left, right]));
  assert.equal(stale.currentRevision, child.revisionId);
  assert.equal(stale.expectedBase, base.revisionId);
  assert.equal(winner.browserURL, first.browserURL);
  await checkRecord(winner, changed, "winning update with existing records");

  const betaDir = join(stateDir, "apps", "beta");
  await writeFile(join(betaDir, "data", "fixture-startup"), "fail");
  const failure = await service.call("deploy_app", { ...update, appId: "beta" });
  assert.equal(failure.status, "error");
  assert.equal(failure.code, "deployment-failed");
  assert.equal(failure.recovery, "restored");
  assert.equal(failure.revisionId, base.revisionId);
  assert.equal(failure.browserURL, second.browserURL);
  assert.match(failure.message, /Changed existing repetitions to 6/);
  assert.match(failure.message, /Fixture stopped after migration/);
  await assert.rejects(access(join(betaDir, ".update")), { code: "ENOENT" });
  await checkRecord(await service.call("describe_app", { appId: "beta" }), original, "prior app reopened after failed migration");

  const standalone = await deployRevision({ stateDir, appId: "standalone", revisionId: base.revisionId });
  await standalone.stop();
  const servicePort = service.port;
  await service.close();
  await assert.rejects(access(join(betaDir, ".running")), { code: "ENOENT" });
  service = await launchService(cleanups, fixture, servicePort);
  const { apps } = await service.call("list_apps");
  assert.deepEqual(apps.map(({ appId, name, revisionId, availability }) => [appId, name, revisionId, availability]), [
    ["alpha", alpha.name, child.revisionId, "ready"], ["beta", beta.name, base.revisionId, "ready"],
  ]);
  await checkRecord(await service.call("describe_app", { appId: "alpha" }), changed, "winning update after restart");
  await checkRecord(await service.call("describe_app", { appId: "beta" }), original, "recovered data after restart");

  await service.close();
  await mkdir(join(betaDir, ".running"));
  service = await launchService(cleanups, fixture, servicePort);
  const guarded = await service.call("describe_app", { appId: "beta" });
  assert.equal(guarded.availability, "unavailable");
  assert.deepEqual(guarded.operations, []);
  assert.equal(guarded.revisionId, base.revisionId);
  assert.match(guarded.diagnostic.message, /deployment in progress or running/);
  await access(join(betaDir, ".running"));
  const unaffected = await service.call("describe_app", { appId: "alpha" });
  await checkRecord(unaffected, changed, "another app remains available despite an uncertain guard");
});

test("surface preflight preserves a live app and unavailable rollback retains the committed revision", async t => {
  const cleanups = serviceCleanups(t);
  const fixture = await workoutFixture(t);
  const { stateDir, candidateDir } = fixture;
  const base = await publish(fixture);
  await installMigrationFixture(candidateDir);
  const child = await publish(fixture, base.revisionId);
  await writeFile(join(candidateDir, "pb_hooks", "app-surfaces.json"), '{"browser":{"path":"//example.invalid/"}}');
  const unsafeSurface = await publish(fixture, base.revisionId);

  const service = await launchService(cleanups, fixture);
  const appId = "rollback";
  const app = await service.call("deploy_app", { appId, revisionId: base.revisionId });
  assert.equal(app.status, "ready", JSON.stringify(app));
  await inBrowser(app.browserURL, "create a record before update", page => logSets(page, original));
  const attempt = revisionId => service.call("deploy_app", { appId, revisionId, expectedBase: base.revisionId });
  const invalid = await attempt(unsafeSurface.revisionId);
  assert.equal(invalid.status, "error");
  assert.match(invalid.message, /Invalid pb_hooks\/app-surfaces.json/);
  assert.equal((await service.call("describe_app", { appId })).browserURL, app.browserURL);
  await checkRecord(app, original, "surface preflight leaves the ready process serving");

  const dir = join(stateDir, "apps", appId);
  await writeFile(join(dir, "data", "fixture-startup"), "fail");
  const snapshot = await resolveRevision(stateDir, base.revisionId);
  await writeFile(join(snapshot.packageDir, "tampered"), "prevent restarting the exact tested package");
  const failed = await attempt(child.revisionId);
  assert.equal(failed.status, "error");
  assert.equal(failed.recovery, "unavailable");
  assert.equal(failed.revisionId, base.revisionId);
  assert.equal(failed.browserURL, undefined);
  assert.match(failed.message, /Changed existing repetitions to 6/);
  assert.match(failed.diagnostic.message, /differs from the verified package/);
  assert.equal((await readFile(join(dir, "revision"), "utf8")).trim(), base.revisionId);
  await assert.rejects(access(join(dir, ".update")), { code: "ENOENT" });
  await assert.rejects(access(join(dir, ".running")), { code: "ENOENT" });
  const report = await service.call("describe_app", { appId });
  assert.equal(report.availability, "unavailable");
  assert.deepEqual(report.diagnostic, failed.diagnostic);
});
