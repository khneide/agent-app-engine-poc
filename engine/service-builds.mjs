import { createHash } from "node:crypto";
import {
  buildDirectory, inspectBuild, listBuildIds, readServiceReceipt, recordSubmission, writeBuildRecord,
} from "./build.mjs";
import { defaultMaxRepairs, generateAcceptedSubmission, validateRepairLimit } from "./generate.mjs";

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function requestBuildId(requestDigest) {
  const prefix = requestDigest.slice(0, 32);
  // Use the build store's UUID layout for a stable lookup of this request.
  return `${prefix.slice(0, 8)}-${prefix.slice(8, 12)}-4${prefix.slice(13, 16)}-8${prefix.slice(17, 20)}-${prefix.slice(20)}`;
}

function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true;
    throw error;
  }
}

function pending(record) {
  return record.status === "accepted" || record.status === "generating";
}

export function createBuildService({ stateDir, maxRepairs = defaultMaxRepairs, builder, verificationPlanner }) {
  validateRepairLimit(maxRepairs);
  const submissions = new Set();
  const jobs = new Set();
  let closing = false;

  async function failPending(buildId, message, diagnostics) {
    const record = await inspectBuild({ stateDir, buildId });
    if (!pending(record)) return;
    await writeBuildRecord(buildDirectory(stateDir, buildId), {
      ...record, status: "failed", message, ...(diagnostics && { diagnostics }),
    });
  }

  async function replay(buildId, expected) {
    const receipt = await readServiceReceipt(stateDir, buildId);
    if (!receipt) return;
    if (receipt.requestDigest !== expected.requestDigest || receipt.inputDigest !== expected.inputDigest) {
      return { status: "conflict", message: "This request ID already identifies a different submission. Use a new request ID for different input." };
    }
    const { status } = await inspectBuild({ stateDir, buildId });
    return { buildId, status };
  }

  function start(submission) {
    const job = generateAcceptedSubmission({ stateDir, submission, maxRepairs, builder, verificationPlanner })
      .catch(error => failPending(submission.buildId, error.message))
      .catch(error => console.error(`Could not record the outcome for build ${submission.buildId}: ${error.message}`));
    jobs.add(job);
    job.then(() => jobs.delete(job));
  }

  async function accept({ spec, baseRevisionId, requestId }) {
    const requestDigest = requestId === undefined ? undefined : digest(JSON.stringify(["app-engine-submit-build", requestId]));
    const buildId = requestDigest && requestBuildId(requestDigest);
    const serviceReceipt = {
      ownerPid: process.pid,
      inputDigest: digest(JSON.stringify([baseRevisionId ?? null, spec])),
      ...(requestDigest && { requestDigest }),
    };

    if (buildId) {
      const existing = await replay(buildId, serviceReceipt);
      if (existing) return existing;
    }

    let submission;
    try {
      submission = await recordSubmission({ stateDir, specBytes: Buffer.from(spec), baseRevisionId, buildId, serviceReceipt });
    } catch (error) {
      // A concurrent request can publish the same build while this one validates.
      if (buildId && ["EEXIST", "ENOTEMPTY"].includes(error.code)) {
        const existing = await replay(buildId, serviceReceipt);
        if (existing) return existing;
      }
      throw error;
    }
    if (submission.status === "accepted") start(submission);
    return submission;
  }

  return {
    async recoverInterrupted() {
      for (const buildId of await listBuildIds(stateDir)) {
        const receipt = await readServiceReceipt(stateDir, buildId);
        if (!receipt || processExists(receipt.ownerPid)) continue;
        const message = "The service stopped before this build finished. Submit again with a new request ID to start a new build.";
        await failPending(buildId, message, [{ code: "build-interrupted", message }]);
      }
    },

    async submit(input) {
      if (closing) return { status: "error", message: "The build service is shutting down." };
      const submission = accept(input);
      submissions.add(submission);
      try {
        return await submission;
      } finally {
        submissions.delete(submission);
      }
    },

    async get({ buildId, includeSpec }) {
      const record = await inspectBuild({ stateDir, buildId });
      if (!includeSpec) return record;
      const spec = await inspectBuild({ stateDir, buildId, spec: true });
      return { ...record, spec: spec.toString("utf8") };
    },

    async drain() {
      closing = true;
      await Promise.allSettled(submissions);
      await Promise.all(jobs);
    },
  };
}
