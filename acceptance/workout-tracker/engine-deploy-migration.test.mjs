import assert from "node:assert/strict";
import { access, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { buildDirectory, writeBuildRecord } from "../../engine/build.mjs";
import { localPort, withDeployment, workoutFixture } from "./engine-fixture.mjs";
import { expectHistory, inBrowser, logSets, viewWeek, week } from "./workouts.mjs";

const original = [["2026-12-01", "migration squat", "5", "working", "60 kg"]];
const changed = [["2026-12-01", "migration squat", "6", "working", "60 kg"]];

async function installMigrationFixture(candidateDir) {
  await writeFile(join(candidateDir, "pb_migrations", "1796238902_change_fixture_repetitions.js"), `
migrate((app) => {
    for (const set of app.findRecordsByFilter("workout_sets", "exercise = 'migration squat'", "", 0, 0)) {
        set.set("repetitions", set.getInt("repetitions") + 1);
        app.save(set);
        console.log("Changed existing repetitions to " + set.getInt("repetitions"));
    }
}, (app) => {
    for (const set of app.findRecordsByFilter("workout_sets", "exercise = 'migration squat'", "", 0, 0)) {
        set.set("repetitions", set.getInt("repetitions") - 1);
        app.save(set);
    }
});
`);
  await rename(join(candidateDir, "start"), join(candidateDir, "start-pocketbase"));
  await writeFile(join(candidateDir, "start"), `#!/bin/sh
set -eu
package="$(dirname "$0")"
data="$4"
if [ -f "$data/fixture-startup" ]; then
  "$package/runtime/pocketbase" migrate up --dir="$data" --migrationsDir="$package/pb_migrations"
  if [ "$(cat "$data/fixture-startup")" = fail ]; then
    echo "Fixture stopped after migration" >&2
    exit 23
  fi
  exec node "$package/hold.cjs" "$data"
fi
exec "$package/start-pocketbase" "$@"
`, { mode: 0o700 });
  await writeFile(join(candidateDir, "hold.cjs"), `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
process.on("SIGTERM", () => process.exit(0));
writeFileSync(join(process.argv[2], "fixture-pid"), String(process.pid));
setInterval(() => {}, 100);
`);
}

async function assertHistory(url, rows, phase) {
  await inBrowser(url, phase, async page => {
    await viewWeek(page, week);
    await expectHistory(page, week, rows);
  });
}

async function waitFor(check, diagnostic) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error(diagnostic);
}

async function stopFixtureProcess(pid) {
  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    return;
  }
  await waitFor(() => {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") return true;
      throw error;
    }
  }, "The fixture launcher did not stop");
}

test("conditional deployments migrate old records and recover the complete prior data on startup failure", async t => {
  const { build, command, candidateDir, stateDir } = await workoutFixture(t);
  const buildFixture = async () => {
    const { stdout } = await build();
    const result = JSON.parse(stdout);
    assert.equal(result.status, "passed", stdout);
    return result;
  };
  const base = await buildFixture();
  await installMigrationFixture(candidateDir);
  const child = await buildFixture();
  // This harness tests deployment against a prepared package with recorded lineage.
  await writeBuildRecord(buildDirectory(stateDir, child.buildId), { ...child, baseRevisionId: base.revisionId });
  const update = (...args) => command(...args, "--expected-base", base.revisionId);

  const port = await localPort();
  async function seed(appId) {
    await withDeployment(command, base.revisionId, appId, port, url =>
      inBrowser(url, "base app", page => logSets(page, original)));
    return join(stateDir, "apps", appId);
  }

  await t.test("migration runs once against persisted records", async () => {
    const app = "successful-migration";
    const appDir = await seed(app);
    await withDeployment(update, child.revisionId, app, port, url =>
      assertHistory(url, changed, "after migration"));
    await assert.rejects(access(join(appDir, ".update")), { code: "ENOENT" });
    await withDeployment(command, child.revisionId, app, port, url =>
      assertHistory(url, changed, "after reapplying the child"));
  });

  await t.test("startup failure after a committed migration rolls back", async () => {
    const app = "failed-migration";
    const appDir = await seed(app);
    await writeFile(join(appDir, "data", "fixture-startup"), "fail");

    await assert.rejects(update("deploy", "--app", app, "--revision", child.revisionId, "--port", String(port)), error => {
      assert.equal(error.code, 1);
      const { status, message } = JSON.parse(error.stderr);
      assert.equal(status, "error");
      assert.match(message, /exited with code 23/);
      assert.match(message, /Changed existing repetitions to 6/);
      assert.match(message, /Fixture stopped after migration/);
      return true;
    });
    assert.equal((await readFile(join(appDir, "revision"), "utf8")).trim(), base.revisionId);
    await assert.rejects(access(join(appDir, ".update")), { code: "ENOENT" });
    await withDeployment(command, base.revisionId, app, port, url =>
      assertHistory(url, original, "after failed startup"));
  });

  await t.test("an interrupted controller keeps the partially migrated database guarded", async () => {
    const app = "interrupted-migration";
    const appDir = await seed(app);
    const data = join(appDir, "data");
    await writeFile(join(data, "fixture-startup"), "hold");
    const args = ["deploy", "--app", app, "--port", String(port)];
    const deployment = update(...args, "--revision", child.revisionId);
    const { child: controller } = deployment;
    deployment.catch(() => {});

    let pid;
    let interrupted = false;
    let stopped = false;
    try {
      pid = await waitFor(async () => {
        if (controller.exitCode !== null) await deployment;
        try {
          return Number(await readFile(join(data, "fixture-pid"), "utf8"));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }, "The fixture did not finish migrating");
      assert.ok(Number.isSafeInteger(pid) && pid > 0);
      assert.equal(controller.kill("SIGKILL"), true);
      interrupted = true;
      await assert.rejects(deployment, { signal: "SIGKILL" });

      await assert.rejects(command(...args, "--revision", base.revisionId), error => {
        assert.match(JSON.parse(error.stderr).message, /An update is pending.*README recovery procedure/);
        return true;
      });
      await stopFixtureProcess(pid);
      stopped = true;
      await rmdir(join(appDir, ".running"));
      await withDeployment(command, base.revisionId, app, port, url =>
        assertHistory(url, original, "after interrupted recovery"));
      await assert.rejects(access(join(appDir, ".update")), { code: "ENOENT" });
      await assert.rejects(access(join(data, "fixture-pid")), { code: "ENOENT" });
    } finally {
      if (!interrupted) {
        controller.kill("SIGTERM");
        await deployment.catch(() => {});
      } else if (!stopped) {
        await stopFixtureProcess(pid);
      }
    }
  });
});
