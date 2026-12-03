import { execFile } from "node:child_process";
import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { launchPackage } from "../../engine/runtime.mjs";

const exec = promisify(execFile);

function scrubLogText(text) {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/(?:file:\/\/)?\/(?:private\/(?:tmp|var)|tmp|var\/folders|Users|home)\/[^\s"'<>]+/g, "[local path]")
    .trim();
}

async function recentPocketBaseErrors(dataDir) {
  if (!dataDir) return [];
  const path = join(dataDir, "auxiliary.db");
  try {
    // The stopped app's log database is optional, and its contents are untrusted.
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const entry = lstatSync(path + suffix, { throwIfNoEntry: false });
      if (!entry && suffix) continue;
      if (!entry?.isFile() || entry.nlink !== 1) return [];
    }
    const database = `${pathToFileURL(path)}?immutable=1`;
    const { stdout } = await exec("sqlite3", ["-batch", "-safe", "-readonly", "-init", "/dev/null", "-json", database, `
      PRAGMA trusted_schema = OFF;
      SELECT substr(json_extract(data, '$.method'), 1, 16) AS method,
             substr(json_extract(data, '$.url'), 1, 240) AS path,
             json_extract(data, '$.status') AS status,
             substr(json_extract(data, '$.error'), 1, 1024) AS error
        FROM _logs
       WHERE level >= 4 AND json_valid(data) AND json_extract(data, '$.type') = 'request'
         AND json_type(data, '$.error') = 'text'
       ORDER BY created DESC LIMIT 3;
    `], { timeout: 1000, maxBuffer: 16 * 1024 });
    return JSON.parse(stdout || "[]").flatMap(row => {
      const observed = scrubLogText(row.error);
      if (!observed) return [];
      const method = /^[A-Z]{1,16}$/.test(row.method ?? "") ? row.method : null;
      const requestPath = String(row.path ?? "").split(/[?#]/, 1)[0];
      const request = method && /^\/(?!\/)/.test(requestPath) ? `${method} ${scrubLogText(requestPath)}` : method;
      const status = Number.isInteger(row.status) && row.status >= 100 && row.status <= 599 ? `HTTP ${row.status}` : null;
      const context = [request, status].filter(Boolean).join(", ");
      const sample = observed.length > 320 ? `${observed.slice(0, 320)}…` : observed;
      return [`PocketBase request error${context ? ` (${context})` : ""}: ${sample}`];
    });
  } catch {
    return []; // Missing SQLite support or logs must not hide the scenario failure.
  }
}

// Each callback gets a ready package. Restart preserves its URL and storage,
// with an optional replacement package.
export async function withScenario(packageDir, name, exercise) {
  const failures = [];
  let dataDir, port, current;
  function removeData() {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  }
  function interrupted(signal) {
    current?.forceStop();
    removeData();
    process.exit(signal === "SIGINT" ? 130 : 143);
  }
  async function stopPackage() {
    try {
      await current?.stop();
    } finally {
      current = undefined;
    }
  }
  try {
    dataDir = mkdtempSync(join(resolve(tmpdir()), "workout-acceptance-"));
    process.once("SIGINT", interrupted);
    process.once("SIGTERM", interrupted);
    async function startPackage() {
      current = await launchPackage({ packageDir, port, dataDir });
      port = current.port;
      await current.ready();
    }
    await startPackage();
    await exercise({
      baseURL: current.baseURL,
      async restart(nextPackageDir = packageDir) {
        current.assertRunning();
        await stopPackage();
        packageDir = nextPackageDir;
        await startPackage();
      },
    });
    current.assertRunning();
  } catch (error) {
    failures.push(error.message);
  }

  try {
    await stopPackage();
  } catch (error) {
    failures.push(error.message);
  }
  if (failures.length) failures.push(...await recentPocketBaseErrors(dataDir));
  process.removeListener("SIGINT", interrupted);
  process.removeListener("SIGTERM", interrupted);
  try {
    removeData();
  } catch (error) {
    failures.push(`launcher could not remove scenario data: ${error.message}`);
  }
  if (failures.length) throw new Error(`${name} — ${failures.join("\n")}`);
}
