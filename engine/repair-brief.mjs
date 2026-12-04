import { stripVTControlCharacters } from "node:util";

const groupLimit = 6;
const scenarioIdLimit = 24;
const scenarioSampleBytes = 768;

// Bound values by their JSON-encoded byte size, including escaping and Unicode.
function preview(value, limit = 320, preserveTail = false) {
  if (value === undefined) return;
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded) <= limit) return value;

  const isText = typeof value === "string";
  const text = isText ? value : encoded;
  const budget = isText ? limit : limit - Buffer.byteLength('{"preview":""}') + 2;
  let low = 0;
  let high = Math.min(text.length - 1, budget);
  let excerpt = "…";
  while (low <= high) {
    const length = Math.floor((low + high) / 2);
    const head = preserveTail ? Math.ceil(length / 2) : length;
    const tail = length - head;
    const start = text.slice(0, head).toWellFormed();
    const candidate = tail ? `${start}\n…\n${text.slice(-tail).toWellFormed()}` : `${start}…`;
    if (Buffer.byteLength(JSON.stringify(candidate)) <= budget) {
      excerpt = candidate;
      low = length + 1;
    } else {
      high = length - 1;
    }
  }
  return isText ? excerpt : { preview: excerpt };
}

function readable(text) {
  return typeof text === "string" ? stripVTControlCharacters(text).trim() : undefined;
}

function normalizedDiagnostic(value) {
  if (typeof value !== "string") return value;
  return readable(value).replaceAll("\r\n", "\n")
    .replace(/(https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])):\d+\b/g, "$1:[port]");
}

function failureMessage(scenario, step) {
  const message = readable(scenario.message);
  if (message === readable(step?.observed)) return;
  if (!step || !message) return message;
  const prefix = `Expected ${JSON.stringify(step.expected)}, observed ${JSON.stringify(step.observed)}.`;
  return (message.startsWith(prefix) ? message.slice(prefix.length).trim() : message) || undefined;
}

function setupStep(step, scenarioId) {
  if (!step) return;
  const { phase, action, target, replayVerified } = step;
  return { scenarioId, phase, action, target: preview(target, 120), ...(replayVerified && { replayVerified }) };
}

function collectSetup(setup, scenario, preceding) {
  if (!setup.writeReplays) {
    const replayed = preceding.filter(step => step.replayVerified);
    if (replayed.length) {
      setup.writeReplays = { count: replayed.length, last: setupStep(replayed.at(-1), scenario.scenarioId) };
    }
  }
  setup.baseCall ??= setupStep(preceding.findLast(step => step.phase === "base" && step.action === "call"), scenario.scenarioId);
  setup.navigationOrRestart ??= setupStep(preceding.findLast(step => step.action === "open" || step.action === "restart"), scenario.scenarioId);
}

function scenarioSample(scenario, preceding, phase, action) {
  const sample = { check: scenario.check, id: scenario.scenarioId, name: preview(scenario.scenario, 144) };
  if (action === "click") {
    const lastNavigation = preceding.findLastIndex(step => step.phase === phase && (step.action === "open" || step.action === "restart"));
    const fills = preceding.slice(lastNavigation + 1).filter(step => step.phase === phase && step.action === "fill");
    const labels = Array.from(new Set(fills.map(step => step.target))).slice(0, 3);
    sample.completedFieldFills = { count: fills.length, labels: labels.map(label => preview(label, 48)) };
  }
  return sample;
}

function derivedFailures(scenarios) {
  const groups = new Map();
  let failedScenarioCount = 0;
  for (const scenario of scenarios) {
    if (scenario.status !== "failed") continue;
    failedScenarioCount += 1;
    const index = scenario.steps?.findIndex(step => step.status === "failed") ?? -1;
    const step = scenario.steps?.[index];
    const phase = scenario.failedPhase ?? step?.phase ?? "cleanup";
    const { action, target, expected, observed, comparison, property, row, source } = step ?? {};
    const { operation, container } = source ?? {};
    const observationIsDiagnostic = typeof observed === "string" && readable(scenario.message) === readable(observed);
    const message = failureMessage(scenario, step);
    const cleanupError = readable(scenario.cleanupError);
    // Group on the original diagnostic and observation, before preview truncation.
    const key = JSON.stringify([
      phase, action, target, expected, observationIsDiagnostic ? normalizedDiagnostic(observed) : observed,
      comparison, property, row, operation, container,
      normalizedDiagnostic(message), normalizedDiagnostic(cleanupError),
    ]);
    if (!groups.has(key)) {
      const group = { count: 0, scenarioIds: [], setup: {} };
      if (groups.size < groupLimit) {
        Object.assign(group, {
          phase,
          scenarioSamples: [],
          action, target: preview(target, 144), comparison, property, row: preview(row, 144),
          expected: preview(expected),
          observed: preview(observationIsDiagnostic ? readable(observed) : observed, 320, observationIsDiagnostic),
          ...(source && { source: {
            operation: preview(operation, 120), callStep: source.callStep,
            ...(container && { container: {
              path: preview(container.path, 120),
              arrayLength: container.arrayLength,
              preview: preview(container.preview, 240),
            } }),
          } }),
          message: preview(message, 420, true), cleanupError: preview(cleanupError, 240, true),
        });
      }
      groups.set(key, group);
    }
    const group = groups.get(key);
    group.count += 1;
    if (!group.scenarioSamples) continue;
    if (scenario.scenarioId && group.scenarioIds.length < scenarioIdLimit && !group.scenarioIds.includes(scenario.scenarioId)) {
      group.scenarioIds.push(scenario.scenarioId);
    }
    const preceding = (scenario.steps ?? []).slice(0, index === -1 ? undefined : index).filter(step => step.status === "passed");
    const samples = [...group.scenarioSamples, scenarioSample(scenario, preceding, phase, action)];
    if (Buffer.byteLength(JSON.stringify(samples)) <= scenarioSampleBytes) group.scenarioSamples = samples;
    collectSetup(group.setup, scenario, preceding);
  }
  return {
    scenarioCount: scenarios.length, failedScenarioCount, failureGroupCount: groups.size,
    failures: Array.from(groups.values()).slice(0, groupLimit),
  };
}

export function repairBrief({ attempt, message, verification, previousAttempt }) {
  const brief = { attempt, message: preview(readable(message), 640, true), previousAttempt };
  if (!verification) return brief;
  const { exitCode, signal, checkDigest, scenarios, stdout, stderr } = verification;
  brief.verification = {
    exitCode, signal, checkDigest,
    ...(Array.isArray(scenarios) ? derivedFailures(scenarios) : {
      message: preview(readable(verification.message), 640, true),
      stderr: preview(readable(stderr) || undefined, 1200, true),
      stdout: preview(readable(stdout) || undefined, 800, true),
    }),
  };
  return brief;
}
