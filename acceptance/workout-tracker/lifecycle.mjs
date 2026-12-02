import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchPackage } from "../../engine/runtime.mjs";

// Each callback gets a ready package. Restart preserves its URL and storage.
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
      async restart() {
        current.assertRunning();
        await stopPackage();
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
  process.removeListener("SIGINT", interrupted);
  process.removeListener("SIGTERM", interrupted);
  try {
    removeData();
  } catch (error) {
    failures.push(`launcher could not remove scenario data: ${error.message}`);
  }
  if (failures.length) throw new Error(`${name} — ${failures.join("\n")}`);
}
