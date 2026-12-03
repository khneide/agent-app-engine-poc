import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { digestPackage, snapshotPackage } from "./package.mjs";
import { validateSubmission, validateSubmissionBytes } from "./validate.mjs";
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

export async function recordSubmission({
  stateDir, specPath, specBytes, baseRevisionId, buildId = randomUUID(), serviceReceipt,
}) {
  const submission = specBytes === undefined ? await validateSubmission(specPath) : await validateSubmissionBytes(specBytes);
  if (!submission.valid) return { status: "invalid", diagnostics: submission.diagnostics };

  const buildDir = buildDirectory(stateDir, buildId);
  const buildsDir = resolve(stateDir, "builds");
  await mkdir(buildsDir, { recursive: true, mode: 0o700 });
  await requireDirectory(buildsDir);

  const staging = await mkdtemp(join(buildsDir, ".pending-"));
  const record = { status: "accepted", buildId, ...(baseRevisionId && { baseRevisionId }) };
  try {
    await writeFile(join(staging, "spec.md"), submission.bytes, { mode: 0o600, flag: "wx" });
    if (serviceReceipt) {
      await writeFile(join(staging, "service-submission.json"), `${JSON.stringify(serviceReceipt)}\n`, { mode: 0o600, flag: "wx" });
    }
    await writeBuildRecord(staging, record);
    await rename(staging, buildDir);
    return record;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function readServiceReceipt(stateDir, buildId) {
  const buildDir = buildDirectory(stateDir, buildId);
  try {
    await requireDirectory(resolve(stateDir, "builds"));
    await requireDirectory(buildDir);
    return JSON.parse(await readBuildFile(join(buildDir, "service-submission.json")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export async function listBuildIds(stateDir) {
  const buildsDir = resolve(stateDir, "builds");
  try {
    await requireDirectory(buildsDir);
    const entries = await readdir(buildsDir, { withFileTypes: true });
    return entries.filter(entry => entry.isDirectory() && buildIdPattern.test(entry.name)).map(entry => entry.name);
  } catch (error) {
    if (error.code === "ENOENT") return [];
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

export function candidatePackageDirectory(buildDir, attempt) {
  if (attempt === undefined) return join(buildDir, "package");
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error("Candidate attempt must be a positive integer.");
  }
  return join(buildDir, "attempts", String(attempt), "package");
}

async function verificationDigestFailure(packageDir, packageDigest) {
  try {
    if (await digestPackage(packageDir) !== packageDigest) {
      return "The package changed during acceptance verification.";
    }
  } catch (error) {
    return `Could not check the package after acceptance verification: ${error.message}`;
  }
}

export async function verifyCandidate({ candidateDir, packageDir, runnerPath, verify = verifyPackage }) {
  let packageDigest;
  try {
    await snapshotPackage(candidateDir, packageDir);
    packageDigest = await digestPackage(packageDir);
  } catch (error) {
    return { status: "failed", message: `Could not snapshot candidate: ${error.message}` };
  }

  const verification = await verify({ packageDir, runnerPath, packageDigest });
  if (verification.exitCode !== 0) return { status: "failed", verification };
  const message = await verificationDigestFailure(packageDir, packageDigest);
  if (message) return { status: "failed", verification, message };
  return { status: "passed", packageDigest, verification };
}

export async function publishRevision({ stateDir, buildId, candidate, attempt, evidence = {} }) {
  const { packageDigest, verification } = candidate;
  if (candidate.status !== "passed" || verification?.exitCode !== 0 || !packageDigest) {
    throw new Error("A candidate must pass acceptance verification before publication.");
  }

  const buildDir = buildDirectory(stateDir, buildId);
  const packageDir = candidatePackageDirectory(buildDir, attempt);
  const message = await verificationDigestFailure(packageDir, packageDigest);
  const result = message
    ? { ...evidence, status: "failed", buildId, verification, message }
    : { ...evidence, status: "passed", buildId, revisionId: `rev-${buildId}`, packageDigest, verification };
  if (!message && attempt !== undefined) result.packageAttempt = attempt;
  // The terminal record publishes the completed snapshot and its verification together.
  await writeBuildRecord(buildDir, result);
  return result;
}

export async function buildPackage({ stateDir, specPath, candidateDir, runnerPath }) {
  const submission = await recordSubmission({ stateDir, specPath });
  if (submission.status !== "accepted") return submission;

  const { buildId } = submission;
  const buildDir = buildDirectory(stateDir, buildId);
  const packageDir = candidatePackageDirectory(buildDir);
  const candidate = await verifyCandidate({ candidateDir, packageDir, runnerPath });
  if (candidate.status === "passed") return publishRevision({ stateDir, buildId, candidate });

  const result = { ...candidate, buildId };
  await writeBuildRecord(buildDir, result);
  return result;
}

async function resolvePublishedRevision(stateDir, revisionId) {
  const unavailable = () => new Error(`Unknown or unpublished revision ${JSON.stringify(revisionId)}`);
  if (typeof revisionId !== "string" || !revisionId.startsWith("rev-") || revisionId.length !== 40) {
    throw unavailable();
  }
  const buildId = revisionId.slice(4);
  if (!buildIdPattern.test(buildId)) throw unavailable();

  const record = await inspectBuild({ stateDir, buildId }).catch(error => {
    if (error.code === "ENOENT" || error.cause?.code === "ENOENT") throw unavailable();
    throw error;
  });
  if (record.status !== "passed" || record.revisionId !== revisionId) throw unavailable();

  const packageDir = candidatePackageDirectory(buildDirectory(stateDir, buildId), record.packageAttempt);
  const observedDigest = await digestPackage(packageDir).catch(error => {
    throw new Error(`Could not check the stored package for ${revisionId}: ${error.message}`, { cause: error });
  });
  if (observedDigest !== record.packageDigest) {
    throw new Error(`The stored package for ${revisionId} differs from the verified package.`);
  }
  return { packageDir, record };
}

export async function resolveRevision(stateDir, revisionId) {
  const { packageDir, record } = await resolvePublishedRevision(stateDir, revisionId);
  const { buildId, baseRevisionId } = record;
  const revision = { packageDir, buildId, revisionId };
  if (baseRevisionId !== undefined) revision.baseRevisionId = baseRevisionId;
  if (record.packageAttempt !== undefined) revision.isolated = true;
  return revision;
}

export async function resolveRevisionBase(stateDir, revisionId) {
  try {
    const { packageDir, record } = await resolvePublishedRevision(stateDir, revisionId);
    const { buildId, packageAttempt, packageDigest, attempts } = record;
    const attempt = attempts?.find(item => item.number === packageAttempt && item.status === "passed");
    if (packageAttempt === undefined || !attempt?.sourceDigest || attempt.packageDigest !== packageDigest) {
      throw new Error("The published revision has no retained source from its passing attempt.");
    }
    const { sourceDigest } = attempt;
    const sourceDir = join(dirname(packageDir), "source");
    if (await digestPackage(sourceDir) !== sourceDigest) {
      throw new Error("The retained source differs from the source of the passing attempt.");
    }
    const buildDir = buildDirectory(stateDir, buildId);
    const spec = await readBuildFile(join(buildDir, "spec.md"));
    return { buildId, buildDir, revisionId, packageDir, packageDigest, sourceDir, sourceDigest, spec, checks: record.checks };
  } catch (error) {
    throw new Error(`Cannot use base revision ${JSON.stringify(revisionId)}. ${error.message}`, { cause: error });
  }
}
