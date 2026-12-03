import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { workoutFixture } from "./engine-fixture.mjs";

async function inspectFailedBuild({ build, command, candidateDir }) {
  const submitted = await build().then(
    ({ stdout }) => assert.fail(`Expected build failure, received ${stdout}`),
    error => {
      assert.equal(error.code, 1, error.message);
      assert.ok(error.stdout, error.stderr);
      return JSON.parse(error.stdout);
    },
  );
  assert.equal(submitted.status, "failed", JSON.stringify(submitted));
  assert.ok(submitted.buildId);
  assert.equal(submitted.verification.exitCode, 1, JSON.stringify(submitted.verification));
  assert.equal(Object.hasOwn(submitted, "revisionId"), false);

  await rm(candidateDir, { recursive: true });
  const { stdout } = await command("inspect", "--build", submitted.buildId);
  const inspected = JSON.parse(stdout);
  assert.deepEqual(inspected, submitted);
  return inspected.verification;
}

test("the workout build retains the documented warm-up counting failure", async t => {
  const fixture = await workoutFixture(t);
  const path = join(fixture.candidateDir, "pb_hooks", "workouts.js");
  const source = await readFile(path, "utf8");
  const predicate = 'entries.filter(entry => entry.setType === "working")';
  const defect = 'entries.filter(entry => entry.setType === "working" || entry.setType === "warm-up")';
  assert.equal(source.split(predicate).length, 2, "Expected one weekly working-set filter in the workout fixture");
  await writeFile(path, source.replace(predicate, defect));

  const verification = await inspectFailedBuild(fixture);
  assert.match(verification.stderr,
    /^FAIL Warm-ups stay visible and only working sets contribute to the count — browser \(before restart\) expected Working sets for 2026-11-30 to be "2", observed "3"$/m);
  assert.match(verification.stdout, /^PASS Package starts and restarts \(launcher\)$/m);
  assert.match(verification.stdout, /^PASS A logged set persists across a restart$/m);
});

test("the workout build retains what the browser rendered when controls are missing", async t => {
  const fixture = await workoutFixture(t);
  const path = join(fixture.candidateDir, "pb_hooks", "main.pb.js");
  const source = await readFile(path, "utf8");
  const page = "60,33,68,79,67,84,89,80,69 /private/tmp/candidate/internal " + "65,".repeat(180);
  const handler = 'return require(`${__hooks}/web.js`).showWeek(event);';
  assert.ok(source.includes(handler));
  await writeFile(path, source.replace(handler, `return event.html(200, ${JSON.stringify(page)});`));

  const verification = await inspectFailedBuild(fixture);
  assert.match(verification.stdout, /^PASS Package starts and restarts \(launcher\)$/m);
  assert.match(verification.stderr, /waiting for getByLabel\('Week starting', \{ exact: true \}\)/);
  assert.match(verification.stderr, /^Navigation returned HTTP 200 at http:\/\/127\.0\.0\.1:\d+\/\.$/m);
  assert.match(verification.stderr, /^Visible page text: "60,33,68,79,67,84,89,80,69 \[local path\] [^\n]{1,320}…"$/m);
  assert.doesNotMatch(verification.stderr, /candidate\/internal/);
});

test("the workout build retains the failed launcher's exit and output", async t => {
  const fixture = await workoutFixture(t);
  const path = join(fixture.candidateDir, "start");
  await writeFile(path, "#!/bin/sh\nprintf '%s\\n' 'fixture startup error' >&2\nexit 23\n");

  const verification = await inspectFailedBuild(fixture);
  assert.match(verification.stderr, /^FAIL Package starts and restarts — launcher expected GET \/healthz to return HTTP 200/);
  assert.match(verification.stderr, /observed exited with code 23/);
  assert.match(verification.stderr, /^fixture startup error$/m);
});
