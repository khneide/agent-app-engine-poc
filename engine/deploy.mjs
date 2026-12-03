import { lstat, mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resolveRevision } from "./build.mjs";
import { hasPendingUpdate, preserveAppData, recoverAppUpdate } from "./deploy-recovery.mjs";
import { launchPackage } from "./runtime.mjs";

async function ensureDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await requireDirectory(path);
}

async function requireDirectory(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a directory at ${path}`);
}

async function currentRevisionAt(path) {
  try {
    return (await readFile(path, "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export class DeploymentConflictError extends Error {
  constructor({ appId, expectedBase, currentRevision }) {
    super(`App ${appId} uses revision ${currentRevision}. Expected base revision ${expectedBase}.`);
    this.name = "DeploymentConflictError";
    this.appId = appId;
    this.expectedBase = expectedBase;
    this.currentRevision = currentRevision;
  }
}

export function checkExpectedBase(appId, expectedBase, currentRevision) {
  if (expectedBase !== undefined && currentRevision !== undefined && currentRevision !== expectedBase) {
    throw new DeploymentConflictError({ appId, expectedBase, currentRevision });
  }
}

export function validateAppId(appId) {
  if (typeof appId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,254}$/.test(appId)) {
    throw new Error("The app ID must start with a lowercase ASCII letter or digit and contain only lowercase ASCII letters, digits, hyphens, or underscores (up to 255 characters).");
  }
}

export async function deployedRevision({ stateDir, appId }) {
  validateAppId(appId);
  const appsDir = resolve(stateDir, "apps");
  const appDir = join(appsDir, appId);
  try {
    await requireDirectory(appsDir);
    await requireDirectory(appDir);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  return currentRevisionAt(join(appDir, "revision"));
}

function missingTarget(appId) {
  return new Error(`App ${appId} has no deployed revision. Deploy its base before applying an update.`);
}

export function checkDeploymentTarget({ appId, expectedBase, currentRevision, revisionId, baseRevisionId }) {
  if (expectedBase !== undefined) {
    if (currentRevision === undefined) throw missingTarget(appId);
    checkExpectedBase(appId, expectedBase, currentRevision);
    if (baseRevisionId !== expectedBase) {
      const parent = baseRevisionId ? `was built from ${baseRevisionId}` : "has no recorded base";
      throw new Error(`Revision ${revisionId} ${parent}. The update must be built from ${expectedBase}.`);
    }
  } else if (currentRevision !== undefined && currentRevision !== revisionId) {
    throw new Error(`App ${appId} uses revision ${currentRevision}. Specify the expected base to deploy a different revision.`);
  }
}

export async function deployRevision({ stateDir, revisionId, appId, port, signal, expectedBase }) {
  validateAppId(appId);
  if (typeof port === "string" && /^[0-9]+$/.test(port)) port = Number(port);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error("The deployment port must be an integer from 1 through 65535.");
  }
  if (expectedBase !== undefined && (typeof expectedBase !== "string" || !expectedBase)) {
    throw new Error("The expected base must be a revision ID.");
  }

  signal?.throwIfAborted();
  const { packageDir, isolated, baseRevisionId } = await resolveRevision(stateDir, revisionId);
  signal?.throwIfAborted();
  const appsDir = resolve(stateDir, "apps");
  const appDir = join(appsDir, appId);
  const dataDir = join(appDir, "data");
  const lockDir = join(appDir, ".running");
  const revisionPath = join(appDir, "revision");

  if (expectedBase === undefined) {
    await ensureDirectory(appsDir);
    await ensureDirectory(appDir);
  } else {
    try {
      await requireDirectory(appsDir);
      await requireDirectory(appDir);
    } catch (error) {
      if (error.code === "ENOENT") throw missingTarget(appId);
      throw error;
    }
  }
  try {
    await mkdir(lockDir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    // Reading the marker while busy can explain a rejection. Only its value
    // under the guard may authorize a change.
    if (expectedBase !== undefined) {
      checkExpectedBase(appId, expectedBase, await currentRevisionAt(revisionPath));
    }
    const recovery = await hasPendingUpdate(appDir)
      ? " An update is pending. If its controller was interrupted, see the README recovery procedure."
      : "";
    throw new Error(`App ${appId} already has a deployment in progress or running.${recovery}`, { cause: error });
  }

  let runtime, update;
  try {
    const deployedRevision = await currentRevisionAt(revisionPath);
    checkDeploymentTarget({ appId, expectedBase, currentRevision: deployedRevision, revisionId, baseRevisionId });

    await recoverAppUpdate(appDir, deployedRevision);
    if (expectedBase !== undefined) {
      update = await preserveAppData(appDir, deployedRevision, revisionId);
    } else {
      await ensureDirectory(dataDir);
    }

    runtime = await launchPackage({ packageDir, port, dataDir, signal, isolated });
    await runtime.ready();
    runtime.assertRunning();
    if (deployedRevision !== revisionId) {
      const pending = join(update ?? appDir, ".revision.pending");
      await writeFile(pending, `${revisionId}\n`, { mode: 0o600 });
      signal?.throwIfAborted();
      runtime.assertRunning();
      await rename(pending, revisionPath);
    }
    // The marker commits the update. A later deployment can retry cleanup.
    if (update) await recoverAppUpdate(appDir, revisionId).catch(() => {});

    const finished = runtime.wait().finally(() => rmdir(lockDir));
    // If the package exits on its own, release the app even before a caller waits.
    finished.catch(() => {});
    return {
      appId,
      revisionId,
      baseURL: runtime.baseURL,
      port: runtime.port,
      dataDir,
      assertRunning: runtime.assertRunning,
      wait: () => finished,
      async stop() {
        try {
          await runtime.stop();
        } finally {
          await finished;
        }
      },
    };
  } catch (error) {
    let stopped = false;
    try {
      await runtime?.stop();
      stopped = true;
      if (update) await recoverAppUpdate(appDir, await currentRevisionAt(revisionPath));
    } catch (recoveryError) {
      const nextStep = update && !stopped ? "\nThe update guard and backup were retained. See the README recovery procedure." : "";
      throw new AggregateError([error, recoveryError], `${error.message}\n${recoveryError.message}${nextStep}`);
    } finally {
      if (!update || stopped) await rmdir(lockDir);
    }
    throw error;
  }
}
