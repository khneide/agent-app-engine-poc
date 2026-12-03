import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { withScenario } from "./lifecycle.mjs";

const check = fileURLToPath(new URL("./check", import.meta.url));
const exec = promisify(execFile);

function fixture(t, behavior) {
  const dir = mkdtempSync(join(tmpdir(), "workout-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const launcher = `#!/usr/bin/env node
const fs = require("node:fs");
const { join } = require("node:path");
const http = require("node:http");
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const data = process.argv[process.argv.indexOf("--data-dir") + 1];
function record(event) {
  fs.appendFileSync(join(__dirname, "events"), JSON.stringify({ event, data, pid: process.pid }) + "\\n");
}
${behavior}
`;
  writeFileSync(join(dir, "start"), launcher, { mode: 0o755 });
  return dir;
}

function events(dir) {
  return readFileSync(join(dir, "events"), "utf8").trim().split("\n").map(line => JSON.parse(line));
}

test("restart reopens the same storage and a failed independent scenario is cleaned up", async t => {
  const dir = fixture(t, `
record(fs.readdirSync(data).length ? "reopen" : "empty");
fs.writeFileSync(join(data, "record"), "saved");
process.on("SIGTERM", () => { record("term"); process.exit(0); });
http.createServer((req, res) => res.writeHead(req.url === "/healthz" ? 200 : 404).end()).listen(port, "127.0.0.1");
`);
  await withScenario(dir, "restart fixture", app => app.restart());
  await assert.rejects(withScenario(dir, "second scenario", () => {
    throw new Error("browser expected a visible entry");
  }), /second scenario.*browser expected a visible entry/);

  const trace = events(dir);
  assert.deepEqual(trace.map(row => row.event), ["empty", "term", "reopen", "term", "empty", "term"]);
  assert.equal(trace[0].data, trace[2].data);
  assert.notEqual(trace[0].data, trace[4].data);
  for (const { data, pid } of trace) {
    assert.equal(data.startsWith(dir + sep), false);
    assert.equal(existsSync(data), false);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  }
});

test("a failed scenario retains sanitized PocketBase request errors before cleaning up", async t => {
  const options = ["-safe", "-readonly", "-init", "/dev/null", "-json"];
  if (spawnSync("sqlite3", [...options, ":memory:", "SELECT json_valid('{}');"]).status !== 0) {
    return t.skip("optional SQLite diagnostic reader is unavailable");
  }
  const dir = fixture(t, `
record("start");
process.on("SIGTERM", () => {
  const db = join(data, "auxiliary.db");
  const request = JSON.stringify({ type: "request", method: "GET", url: "/?token=query-canary", status: 400,
    error: "ReferenceError: renderPage is not defined at " + join(data, "candidate", "routes.pb.js"),
    details: { requestBody: "body-canary" } });
  require("node:child_process").execFileSync("sqlite3", ["-init", "/dev/null", db,
    "CREATE TABLE _logs (level INTEGER, created TEXT, data TEXT); INSERT INTO _logs VALUES (8, '2026-12-03', '" + request.replaceAll("'", "''") + "');"]);
  record("term");
  process.exit(0);
});
http.createServer((req, res) => res.writeHead(req.url === "/healthz" ? 200 : 400).end()).listen(port, "127.0.0.1");
`);
  await assert.rejects(withScenario(dir, "failed browser case", async app => {
    const response = await fetch(app.baseURL + "/");
    await response.body?.cancel();
    throw new Error(`browser received HTTP ${response.status}`);
  }), error => {
    assert.match(error.message, /^failed browser case — browser received HTTP 400/m);
    assert.match(error.message, /^PocketBase request error \(GET \/, HTTP 400\): ReferenceError: renderPage is not defined at \[local path\]$/m);
    assert.doesNotMatch(error.message, /query-canary|body-canary|candidate\/routes\.pb\.js/);
    return true;
  });
  const [start, stop] = events(dir);
  assert.equal(stop.event, "term");
  assert.equal(existsSync(start.data), false);
  assert.throws(() => process.kill(start.pid, 0), { code: "ESRCH" });
});

test("the CLI reports the scenario, readiness expectation, exit code and launcher output", async t => {
  const dir = fixture(t, 'console.error("fixture startup error"); process.exit(23);');
  await assert.rejects(exec(check, ["--package", dir], { timeout: 5000 }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /FAIL .+ — launcher.*GET \/healthz.*HTTP 200/);
    assert.match(error.stderr, /exited with code 23/);
    assert.match(error.stderr, /fixture startup error/);
    return true;
  });
});

test("a hanging readiness request times out and a package ignoring SIGTERM is stopped", async t => {
  const dir = fixture(t, `
record("start");
process.on("SIGTERM", () => record("term"));
http.createServer(() => {}).listen(port, "127.0.0.1");
`);
  await assert.rejects(exec(check, ["--package", dir], { timeout: 45_000 }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /readiness timed out/);
    assert.match(error.stderr, /forced shutdown/);
    return true;
  });
  const [start, stop] = events(dir);
  assert.equal(stop.event, "term");
  assert.equal(existsSync(start.data), false);
  assert.throws(() => process.kill(start.pid, 0), { code: "ESRCH" });
});
