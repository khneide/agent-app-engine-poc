import { buildDirectory, recordSubmission } from "./build.mjs";

export const defaultMaxRepairs = 2;

export async function generatePackage({ stateDir, specPath, runnerPath, maxRepairs = defaultMaxRepairs, builder }) {
  if (!Number.isSafeInteger(maxRepairs) || maxRepairs < 0) {
    throw new Error("The repair limit must be a nonnegative safe integer.");
  }

  const submission = await recordSubmission({ stateDir, specPath });
  if (submission.status !== "accepted") return submission;

  const { buildId } = submission;
  const buildDir = buildDirectory(stateDir, buildId);
  const { runGeneration } = await import("./generation-workflow.mjs");
  return runGeneration({ stateDir, buildDir, buildId, runnerPath, maxRepairs, builder });
}
