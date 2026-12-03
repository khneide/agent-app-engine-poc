import { cp, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const updateName = ".update";
const stagingName = ".update-preparing";
const retiredName = ".update-retired";
const removeTree = path => rm(path, { recursive: true, force: true });

async function directoryExists(path) {
  try {
    if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a directory at ${path}`);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function hasPendingUpdate(appDir) {
  return await directoryExists(join(appDir, updateName)) || await directoryExists(join(appDir, stagingName));
}

// Hold the app's running guard for preparation and recovery.
export async function preserveAppData(appDir, baseRevision, updateRevision) {
  const staging = join(appDir, stagingName);
  const update = join(appDir, updateName);
  await mkdir(staging, { mode: 0o700 });
  try {
    await cp(join(appDir, "data"), join(staging, "backup"), {
      recursive: true,
      preserveTimestamps: true,
      async filter(path) {
        const entry = await lstat(path);
        if (entry.isDirectory() || entry.isFile()) return true;
        throw new Error(`Cannot preserve app data at ${path}. Use regular files and directories.`);
      },
    });
    await writeFile(join(staging, "revisions.json"), JSON.stringify({ baseRevision, updateRevision }), {
      mode: 0o600, flag: "wx",
    });
    // Publish the backup and manifest together before a package can run.
    await rename(staging, update);
    return update;
  } catch (error) {
    await removeTree(staging);
    throw error;
  }
}

async function restoreData(appDir, update) {
  const data = join(appDir, "data");
  const backup = join(update, "backup");
  // A completed restore has consumed the backup and left the restoring directory.
  const restoring = join(update, "restoring");
  if (await directoryExists(backup)) {
    await mkdir(restoring, { recursive: true, mode: 0o700 });
    try {
      await rename(data, join(restoring, "replaced"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await rename(backup, data);
  } else if (!await directoryExists(restoring) || !await directoryExists(data)) {
    throw new Error("The previous revision's data backup is missing.");
  }
}

export async function recoverAppUpdate(appDir, currentRevision) {
  const update = join(appDir, updateName);
  const retired = join(appDir, retiredName);
  try {
    await removeTree(join(appDir, stagingName));
    await removeTree(retired);
    if (!await directoryExists(update)) return;
    const { baseRevision, updateRevision } = JSON.parse(await readFile(join(update, "revisions.json"), "utf8"));
    if (typeof baseRevision !== "string" || !baseRevision ||
        typeof updateRevision !== "string" || !updateRevision || baseRevision === updateRevision) {
      throw new Error("The update journal has invalid revision identifiers.");
    }
    if (currentRevision === baseRevision) {
      await restoreData(appDir, update);
    } else if (currentRevision !== updateRevision) {
      throw new Error("The deployed revision does not match the update journal.");
    }
    // A crash during recursive cleanup cannot leave an active journal.
    await rename(update, retired);
    await removeTree(retired);
  } catch (error) {
    throw new Error(`Could not recover update in ${appDir}. ${error.message}`, { cause: error });
  }
}
