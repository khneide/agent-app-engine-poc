import { buildDirectory, recordSubmission } from "./build.mjs";

export const defaultMaxRepairs = 2;

async function buildGeneratedPackage({ stateDir, specPath, runnerPath, maxRepairs = defaultMaxRepairs, builder }, baseRevisionId) {
  if (!Number.isSafeInteger(maxRepairs) || maxRepairs < 0) {
    throw new Error("The repair limit must be a nonnegative safe integer.");
  }

  const submission = await recordSubmission({ stateDir, specPath, baseRevisionId });
  if (submission.status !== "accepted") return submission;

  const { buildId } = submission;
  const buildDir = buildDirectory(stateDir, buildId);
  const { runGeneration } = await import("./generation-workflow.mjs");
  return runGeneration({ stateDir, buildDir, buildId, runnerPath, maxRepairs, builder, baseRevisionId });
}

export function generatePackage(options) {
  return buildGeneratedPackage(options);
}

export async function revisePackage(options) {
  const { baseRevisionId } = options;
  if (typeof baseRevisionId !== "string" || !baseRevisionId) {
    throw new Error("A base revision ID is required to revise an app.");
  }
  return buildGeneratedPackage(options, baseRevisionId);
}
