import { buildDirectory, recordSubmission } from "./build.mjs";

export const defaultMaxRepairs = 2;

export function validateRepairLimit(maxRepairs) {
  if (!Number.isSafeInteger(maxRepairs) || maxRepairs < 0) {
    throw new Error("The repair limit must be a nonnegative safe integer.");
  }
}

export async function generateAcceptedSubmission({
  stateDir, submission, runnerPath, maxRepairs = defaultMaxRepairs, builder, verificationPlanner,
}) {
  const { buildId, baseRevisionId } = submission;
  const buildDir = buildDirectory(stateDir, buildId);
  const { runGeneration } = await import("./generation-workflow.mjs");
  return runGeneration({ stateDir, buildDir, buildId, runnerPath, maxRepairs, builder, verificationPlanner, baseRevisionId });
}

async function buildGeneratedPackage({
  stateDir, specPath, runnerPath, maxRepairs = defaultMaxRepairs, builder, verificationPlanner,
}, baseRevisionId) {
  validateRepairLimit(maxRepairs);
  const submission = await recordSubmission({ stateDir, specPath, baseRevisionId });
  if (submission.status !== "accepted") return submission;

  return generateAcceptedSubmission({ stateDir, submission, runnerPath, maxRepairs, builder, verificationPlanner });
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
