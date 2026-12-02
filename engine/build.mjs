import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { digestPackage, snapshotPackage } from "./package.mjs";
import { validateSubmission } from "./validate.mjs";
import { verifyPackage } from "./verify.mjs";

const buildIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function buildDirectory(stateDir, buildId) {
  if (typeof buildId !== "string" || buildId.length !== 36 || !buildIdPattern.test(buildId)) {
    throw new Error("Invalid build ID. Use the ID returned by the build command.");
  }
  return resolve(stateDir, "builds", buildId);
}

async function requireDirectory(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a directory at ${path}`);
}

async function readBuildFile(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error(`Expected a regular file at ${path}`);
    return await file.readFile();
  } finally {
    await file.close();
  }
}

export async function writeBuildRecord(buildDir, record) {
  const temporaryPath = join(buildDir, `.build-${randomUUID()}.json`);
  const file = await open(temporaryPath, "wx", 0o600);
  try {
    try {
      await file.writeFile(`${JSON.stringify(record)}\n`);
    } finally {
      await file.close();
    }
    await rename(temporaryPath, join(buildDir, "build.json"));
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export async function recordSubmission({ stateDir, specPath }) {
  const submission = await validateSubmission(specPath);
  if (!submission.valid) return { status: "invalid", diagnostics: submission.diagnostics };

  const buildId = randomUUID();
  const buildDir = buildDirectory(stateDir, buildId);
  const buildsDir = resolve(stateDir, "builds");
  await mkdir(buildsDir, { recursive: true, mode: 0o700 });
  await requireDirectory(buildsDir);

  const staging = await mkdtemp(join(buildsDir, ".pending-"));
  const record = { status: "accepted", buildId };
  try {
    await writeFile(join(staging, "spec.md"), submission.bytes, { mode: 0o600, flag: "wx" });
    await writeBuildRecord(staging, record);
    await rename(staging, buildDir);
    return record;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function inspectBuild({ stateDir, buildId, spec = false }) {
  const buildDir = buildDirectory(stateDir, buildId);
  try {
    await requireDirectory(resolve(stateDir, "builds"));
    await requireDirectory(buildDir);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`Unknown build ID ${buildId}`, { cause: error });
    throw error;
  }

  const record = JSON.parse(await readBuildFile(join(buildDir, "build.json")));
  if (record?.buildId !== buildId) throw new Error(`Build record does not match ID ${buildId}`);
  return spec ? readBuildFile(join(buildDir, "spec.md")) : record;
}

export async function buildPackage({ stateDir, specPath, candidateDir, runnerPath }) {
  const submission = await recordSubmission({ stateDir, specPath });
  if (submission.status !== "accepted") return submission;

  const { buildId } = submission;
  const buildDir = buildDirectory(stateDir, buildId);
  const packageDir = join(buildDir, "package");
  let packageDigest;
  try {
    await snapshotPackage(candidateDir, packageDir);
    packageDigest = await digestPackage(packageDir);
  } catch (error) {
    const result = { status: "failed", buildId, message: `Could not snapshot candidate: ${error.message}` };
    await writeBuildRecord(buildDir, result);
    return result;
  }

  const verification = await verifyPackage({ packageDir, runnerPath });
  let result = { status: "failed", buildId, verification };
  if (verification.exitCode === 0) {
    try {
      if (await digestPackage(packageDir) === packageDigest) {
        result = { status: "passed", buildId, revisionId: `rev-${buildId}`, packageDigest, verification };
      } else {
        result.message = "The package changed during acceptance verification.";
      }
    } catch (error) {
      result.message = `Could not check the package after acceptance verification: ${error.message}`;
    }
  }

  // The terminal record publishes the completed snapshot and its verification together.
  await writeBuildRecord(buildDir, result);
  return result;
}

export async function resolveRevision(stateDir, revisionId) {
  const unavailable = () => new Error(`Unknown or unpublished revision ${JSON.stringify(revisionId)}`);
  if (typeof revisionId !== "string" || !revisionId.startsWith("rev-") || revisionId.length !== 40) {
    throw unavailable();
  }
  const buildId = revisionId.slice(4);
  if (!buildIdPattern.test(buildId)) throw unavailable();

  const packageDir = join(buildDirectory(stateDir, buildId), "package");
  const record = await inspectBuild({ stateDir, buildId }).catch(error => {
    if (error.code === "ENOENT" || error.cause?.code === "ENOENT") throw unavailable();
    throw error;
  });
  if (record.status !== "passed" || record.revisionId !== revisionId) throw unavailable();

  const observedDigest = await digestPackage(packageDir).catch(error => {
    throw new Error(`Could not check the stored package for ${revisionId}: ${error.message}`, { cause: error });
  });
  if (observedDigest !== record.packageDigest) {
    throw new Error(`The stored package for ${revisionId} differs from the verified package.`);
  }
  return { packageDir, buildId, revisionId };
}
