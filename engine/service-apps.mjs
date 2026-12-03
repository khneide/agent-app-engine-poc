import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { legacySurfacesFromChecks, readSurfaceDeclaration, surfaceDeclarationPath } from "./app-surfaces.mjs";
import { buildDirectory, inspectBuild, resolveRevision } from "./build.mjs";
import {
  checkDeploymentTarget, checkExpectedBase, deployedRevision, DeploymentConflictError, deployRevision, validateAppId,
} from "./deploy.mjs";
import { readFrozenChecks } from "./verification-plan.mjs";

function appGate() {
  let deployment = Promise.resolve();
  const calls = new Set();
  return {
    exclusive(action) {
      const result = Promise.all([deployment, ...calls]).then(action);
      deployment = result.catch(() => {});
      return result;
    },
    shared(action) {
      const result = deployment.then(action);
      const call = result.catch(() => {});
      calls.add(call);
      call.then(() => calls.delete(call));
      return result;
    },
  };
}

async function managedRevision(stateDir, revisionId) {
  const revision = await resolveRevision(stateDir, revisionId);
  let surfaces = await readSurfaceDeclaration(revision.packageDir);
  if (!surfaces) {
    const { checks, verification } = await inspectBuild({ stateDir, buildId: revision.buildId });
    if (checks && verification?.checkDigest === checks.digest) {
      const plan = await readFrozenChecks(buildDirectory(stateDir, revision.buildId), checks);
      surfaces = legacySurfacesFromChecks(plan);
    }
  }
  if (!surfaces) throw new Error(`Revision ${revisionId} has no declared app surfaces. Add ${surfaceDeclarationPath} and build a new revision, or deploy it with the standalone CLI.`);
  return { ...revision, surfaces };
}

function view(entry) {
  const { appId, name, revisionId, buildId, surfaces, live, diagnostic } = entry;
  return {
    appId, name, revisionId, buildId, surfaces,
    availability: live ? "ready" : "unavailable",
    ...(live && surfaces.browser && { browserURL: new URL(surfaces.browser.path, live.baseURL).href }),
    ...(diagnostic && { diagnostic }),
  };
}

export function createAppManager({ stateDir }) {
  const catalog = resolve(stateDir, "app-catalog");
  const entries = new Map();
  const gates = new Map();
  let closing = false;

  function gate(appId) {
    validateAppId(appId);
    if (closing) throw new Error("The app service is shutting down.");
    if (!gates.has(appId)) gates.set(appId, appGate());
    return gates.get(appId);
  }

  async function readName(appId) {
    const path = join(catalog, appId);
    if (!(await lstat(path)).isFile()) throw new Error(`Invalid catalog entry for app ${appId}.`);
    const { name } = JSON.parse(await readFile(path, "utf8"));
    if (typeof name !== "string" || !name.trim()) throw new Error(`Invalid display name for app ${appId}.`);
    return name;
  }

  async function remember(appId, name) {
    await mkdir(catalog, { mode: 0o700, recursive: true });
    if (!(await lstat(catalog)).isDirectory()) throw new Error("The app catalog is not a directory.");
    const pending = join(catalog, ".app-" + randomUUID());
    try {
      await writeFile(pending, JSON.stringify({ name }) + "\n", { flag: "wx", mode: 0o600 });
      // Publish management intent before the runtime can commit its revision marker.
      // A second process can reuse the entry without replacing the original name.
      await link(pending, join(catalog, appId)).catch(error => {
        if (error.code !== "EEXIST") throw error;
      });
    } finally {
      await rm(pending, { force: true });
    }
    const entry = { appId, name: await readName(appId) };
    entries.set(appId, entry);
    return entry;
  }

  function identify(entry, revision) {
    entry.revisionId = revision.revisionId;
    entry.buildId = revision.buildId;
    entry.surfaces = revision.surfaces;
  }

  async function start(entry, revision, { expectedBase, port } = {}) {
    const live = await deployRevision({
      stateDir, appId: entry.appId, revisionId: revision.revisionId, expectedBase, port,
    });
    identify(entry, revision);
    entry.live = live;
    entry.diagnostic = undefined;
    live.wait().catch(error => {
      if (entry.live === live) {
        entry.live = undefined;
        entry.diagnostic = { code: "app-exited", message: error.message };
      }
    });
  }

  async function stop(entry) {
    const live = entry.live;
    entry.live = undefined;
    await live?.stop();
  }

  async function restore(entry) {
    try {
      const revisionId = await deployedRevision({ stateDir, appId: entry.appId });
      if (!revisionId) throw new Error("No verified revision has committed for this app.");
      entry.revisionId = revisionId;
      const revision = await managedRevision(stateDir, revisionId);
      identify(entry, revision);
      await start(entry, revision);
    } catch (error) {
      entry.diagnostic = { code: "app-unavailable", message: error.message };
    }
  }

  async function deploy({ appId, revisionId, expectedBase, name }) {
    const currentRevision = await deployedRevision({ stateDir, appId });
    checkExpectedBase(appId, expectedBase, currentRevision);
    const revision = await managedRevision(stateDir, revisionId);
    checkDeploymentTarget({ appId, expectedBase, currentRevision, revisionId, baseRevisionId: revision.baseRevisionId });
    const entry = entries.get(appId) ?? await remember(appId, name ?? appId);
    const port = entry.live?.port;
    if (entry.live && entry.live.revisionId === revisionId && expectedBase === undefined) {
      try {
        entry.live.assertRunning();
        return { ...view(entry), status: "ready" };
      } catch {
        // The process may have just exited before the wait callback cleared it.
      }
    }

    const prior = currentRevision && (entry.revisionId === currentRevision && entry.surfaces
      ? { revisionId: currentRevision, buildId: entry.buildId, surfaces: entry.surfaces }
      : await managedRevision(stateDir, currentRevision));
    try {
      await stop(entry);
      await start(entry, revision, { expectedBase, port });
      return { ...view(entry), status: "ready" };
    } catch (error) {
      let recovery;
      if (prior && prior.revisionId !== revisionId) {
        try {
          // deployRevision checks the disk marker and reconciles the journal under its guard.
          await start(entry, prior, { port });
          recovery = "restored";
        } catch (recoveryError) {
          entry.revisionId = await deployedRevision({ stateDir, appId }).catch(() => undefined);
          if (entry.revisionId === prior.revisionId) identify(entry, prior);
          else {
            entry.buildId = undefined;
            entry.surfaces = undefined;
          }
          entry.diagnostic = { code: "app-unavailable", message: recoveryError.message };
          recovery = "unavailable";
        }
      } else {
        if (prior) identify(entry, prior);
        entry.diagnostic = { code: "app-unavailable", message: error.message };
      }
      if (error instanceof DeploymentConflictError) throw error;
      return { ...view(entry), status: "error", code: "deployment-failed", message: error.message, recovery };
    }
  }

  function find(appId) {
    const entry = entries.get(appId);
    if (!entry) throw new Error(`Unknown managed app ${appId}. Use list_apps to find an app ID.`);
    return entry;
  }

  function withLiveApp(appId, action, { allowUnavailable = false } = {}) {
    return gate(appId).shared(() => {
      const entry = find(appId);
      if (!entry.live) {
        if (allowUnavailable) return action(view(entry));
        throw new Error(`App ${appId} is unavailable. ${entry.diagnostic?.message ?? "Inspect the deployment and retry it."}`);
      }
      entry.live.assertRunning();
      return action({ ...view(entry), baseURL: entry.live.baseURL });
    });
  }

  return {
    async restore() {
      let files;
      try {
        if (!(await lstat(catalog)).isDirectory()) throw new Error("The app catalog is not a directory.");
        files = await readdir(catalog, { withFileTypes: true });
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
      for (const file of files.filter(file => file.isFile() && !file.name.startsWith("."))) {
        const appId = file.name;
        validateAppId(appId);
        const entry = { appId, name: await readName(appId) };
        entries.set(appId, entry);
        await restore(entry);
      }
    },

    deploy(args) {
      return gate(args.appId).exclusive(() => deploy(args));
    },

    list() {
      return { apps: [...entries.values()].sort((a, b) => a.appId.localeCompare(b.appId)).map(view) };
    },

    describe({ appId }, inspect = info => info) {
      return withLiveApp(appId, ({ baseURL, ...info }) => inspect(info, baseURL), { allowUnavailable: true });
    },

    withLiveApp,

    async close() {
      closing = true;
      const appIds = new Set([...gates.keys(), ...entries.keys()]);
      const settled = await Promise.allSettled([...appIds].map(appId => (gates.get(appId) ?? appGate()).exclusive(async () => {
        const entry = entries.get(appId);
        if (entry) await stop(entry);
      })));
      const failures = settled.filter(result => result.status === "rejected").map(result => result.reason);
      if (failures.length > 0) throw new AggregateError(failures, failures.map(error => error.message).join("\n"));
    },
  };
}
