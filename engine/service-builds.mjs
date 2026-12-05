import { createHash } from "node:crypto";
import {
  buildDirectory, inspectBuild, listBuildIds, readServiceReceipt, recordSubmission, resolveRevisionBase, writeBuildRecord,
} from "./build.mjs";
import { defaultMaxRepairs, generateAcceptedSubmission, validateRepairLimit } from "./generate.mjs";
import { appendSpecRequirements } from "./spec-revision.mjs";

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

function invalidInput(path, message) {
  return { status: "invalid", diagnostics: [{ level: "ERROR", path, message }] };
}

const summarySampleLimit = 3;
const summaryPreviewLimit = 320;

function preview(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined || text.length <= summaryPreviewLimit) return value;
  const excerpt = `${text.slice(0, summaryPreviewLimit - 1).toWellFormed()}…`;
  return typeof value === "string" ? excerpt : { preview: excerpt };
}

function summarizeFailure({ check, scenarioId, scenario, failedPhase, phase, steps, message }) {
  const failure = {
    check, scenarioId: preview(scenarioId), scenario: preview(scenario), phase: preview(failedPhase ?? phase),
  };
  const step = steps?.find(item => item.status === "failed");
  if (!step) return { ...failure, message: preview(message) };

  const { action, target, comparison, expected, observed, source } = step;
  const container = source?.container;
  return {
    ...failure,
    step: {
      action: preview(action), target: preview(target), comparison: preview(comparison),
      expected: preview(expected), observed: preview(observed),
      ...(source && { source: {
        operation: preview(source.operation), callStep: source.callStep,
        ...(container && { container: {
          path: preview(container.path), arrayLength: container.arrayLength, preview: preview(container.preview),
        } }),
      } }),
    },
  };
}

function summarizeVerification({ exitCode, signal, checkDigest, scenarios, message, stderr, stdout }) {
  const verification = { exitCode, signal, checkDigest };
  if (scenarios?.length) {
    const failures = scenarios.filter(item => item.status === "failed");
    return {
      ...verification, scenarioCount: scenarios.length, failedScenarioCount: failures.length,
      ...(failures.length > 0 && { failures: failures.slice(0, summarySampleLimit).map(summarizeFailure) }),
    };
  }
  // Prepared packages and older builds may have only runner output.
  const runnerMessage = exitCode === 0 ? undefined : (message || stderr?.trim() || stdout?.trim());
  return { ...verification, message: preview(runnerMessage) };
}

function summarizeBuild(record) {
  const {
    buildId, status, stage, revisionId, baseRevisionId, interfaceChanges, migration,
    question, scenario, message, diagnostics, attempts,
  } = record;
  const latest = status === "failed" ? attempts?.at(-1) : undefined;
  const verification = record.verification ?? latest?.verification;
  return {
    buildId, status, stage, revisionId, baseRevisionId, attemptCount: attempts?.length,
    interfaceChanges: preview(interfaceChanges), migration: preview(migration),
    question: preview(question), scenario: preview(scenario), message: preview(message ?? latest?.message),
    ...(diagnostics?.length && {
      diagnosticCount: diagnostics.length,
      diagnostics: diagnostics.slice(0, summarySampleLimit).map(({ code, stage, scenario, scenarioId, message }) => ({
        code: preview(code), ...(stage && { stage: preview(stage) }), scenario: preview(scenario), scenarioId: preview(scenarioId),
        message: preview(message),
      })),
    }),
    ...(!pending(record) && verification && { verification: summarizeVerification(verification) }),
  };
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

  async function accept({ spec, appendToBase, baseRevisionId, requestId }) {
    if ((spec === undefined) === (appendToBase === undefined)) {
      return invalidInput("spec", "Supply exactly one of spec (complete OpenSpec) or appendToBase (new requirements).");
    }
    if (appendToBase !== undefined && baseRevisionId === undefined) {
      return invalidInput("baseRevisionId", "Supply the live baseRevisionId when using appendToBase.");
    }

    const requestDigest = requestId === undefined ? undefined : digest(JSON.stringify(["app-engine-submit-build", requestId]));
    const buildId = requestDigest && requestBuildId(requestDigest);
    // Preserve the receipt encoding used by existing complete-spec submissions.
    const input = appendToBase
      ? [baseRevisionId, "appendToBase", appendToBase.requirements, appendToBase.purpose ?? null]
      : [baseRevisionId ?? null, spec];
    const serviceReceipt = {
      ownerPid: process.pid,
      inputDigest: digest(JSON.stringify(input)),
      ...(requestDigest && { requestDigest }),
    };

    if (buildId) {
      const existing = await replay(buildId, serviceReceipt);
      if (existing) return existing;
    }

    let specBytes;
    if (appendToBase) {
      let base;
      try {
        base = await resolveRevisionBase(stateDir, baseRevisionId);
      } catch (error) {
        return invalidInput("baseRevisionId", error.message);
      }
      if (base.checks?.specDigest !== undefined && base.checks.specDigest !== `sha256:${digest(base.spec)}`) {
        return invalidInput("baseRevisionId", "The retained base spec differs from the accepted spec recorded by verification. Use an intact base revision.");
      }
      try {
        specBytes = appendSpecRequirements(base.spec, appendToBase);
      } catch (error) {
        return invalidInput("appendToBase", error.message);
      }
    } else {
      specBytes = Buffer.from(spec);
    }

    let submission;
    try {
      submission = await recordSubmission({ stateDir, specBytes, baseRevisionId, buildId, serviceReceipt });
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

    async get({ buildId, includeSpec, view }) {
      const record = await inspectBuild({ stateDir, buildId });
      const result = view === "summary" ? summarizeBuild(record) : record;
      if (!includeSpec) return result;
      const spec = await inspectBuild({ stateDir, buildId, spec: true });
      return { ...result, spec: spec.toString("utf8") };
    },

    async drain() {
      closing = true;
      await Promise.allSettled(submissions);
      await Promise.all(jobs);
    },
  };
}
