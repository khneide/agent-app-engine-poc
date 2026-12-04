import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { browserOutcomes, hexColor } from "./verification-browser-outcomes.mjs";

const text = z.string().min(1).max(4000);
const id = z.string().regex(/^[SB][1-9]\d*$/);
const path = text.refine(value => /^\/(?!\/)/.test(value) && !/[\\\s#]/.test(value),
  "Use an absolute app path such as / or /mcp, on the app's own origin.");
const fieldPath = z.array(z.union([text, z.number().int().nonnegative()])).max(20);
const count = z.number().int().nonnegative().max(1000);
const comparison = z.enum(["equals", "contains"]);
const action = (name, fields = {}) => z.strictObject({ action: z.literal(name), ...fields });

const step = z.discriminatedUnion("action", [
  action("call", {
    operation: text, effect: z.enum(["read", "write"]), arguments: z.record(z.string(), z.json()),
    endpoint: path.optional(), expectError: z.boolean().optional(), saveAs: text.optional(),
    fromResults: z.array(z.strictObject({ argument: text, result: text, path: fieldPath })).max(20).optional(),
  }),
  action("open", { path }),
  action("fill", { label: text, value: z.string().max(4000) }),
  action("select", { label: text, option: text }),
  action("check", { label: text, checked: z.boolean() }),
  action("click", { role: z.enum(["button", "link"]), name: text }),
  action("assert-result", { result: text.optional(), path: fieldPath.optional(), comparison, expected: z.json() }),
  action("assert-visible", { text, count: count.optional() }),
  action("assert-text", {
    role: z.enum(["alert", "heading", "region", "status", "cell", "rowheader"]),
    name: text.optional(), comparison, expected: text,
  }),
  action("assert-value", { label: text, expected: z.string().max(4000) }),
  action("assert-color", {
    text,
    expected: z.string().regex(hexColor, "Use an RGB hex color such as #123456."),
    property: z.enum(["color", "background-color"]).optional(),
    row: z.strictObject({ table: text.optional(), index: count }).optional(),
  }),
  action("assert-table", {
    name: text.optional(), comparison, rows: z.array(z.array(text)).max(1000),
    allowMissing: z.boolean().optional(),
  }).refine(step => !step.allowMissing || (step.comparison === "equals" && step.rows.length === 0),
    "An absent table can only represent an empty listing."),
  action("restart"),
]);
const steps = z.array(step).min(1).max(100);
const fresh = z.strictObject({ scenario: id, steps });
const transition = z.strictObject({ scenario: id, baseSteps: steps, candidateSteps: steps });
const transitions = z.array(transition).max(100);

const planned = z.strictObject({
  status: z.literal("planned"),
  checks: z.array(fresh).max(100),
  baseChecks: z.array(fresh).max(100).optional(),
  baseChanges: z.array(z.strictObject({ baseScenario: id, scenario: id, reason: text })).max(100).optional(),
  transitions: transitions.optional(),
});
const unresolved = [
  z.strictObject({ status: z.literal("needs-clarification"), scenario: id, question: text }),
  z.strictObject({ status: z.literal("unsupported"), scenario: id, reason: text }),
];

export const verificationPlanSchema = z.discriminatedUnion("status", [planned, ...unresolved]);
export const revisionVerificationPlanSchema = z.discriminatedUnion("status", [
  planned.extend({ transitions: transitions.min(1) }),
  ...unresolved,
]);

export function extractScenarios(spec) {
  const scenarios = [];
  let fence, requirement, scenario;
  for (const line of spec.split(/\r?\n/)) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length
          && !fenceMatch[2].trim()) fence = undefined;
    } else if (fenceMatch) {
      fence = fenceMatch[1];
    } else {
      const heading = /^ {0,3}(#{1,4})\s+(.*)$/.exec(line);
      const newRequirement = heading?.[1] === "###" && /^Requirement:\s*(.+)$/.exec(heading[2]);
      const newScenario = heading?.[1] === "####" && /^Scenario:\s*(.+)$/.exec(heading[2]);
      if (newRequirement) {
        requirement = newRequirement[1].trim();
        scenario = undefined;
      } else if (newScenario && requirement) {
        scenario = { id: `S${scenarios.length + 1}`, requirement, name: newScenario[1].trim(), body: "" };
        scenarios.push(scenario);
        continue;
      } else if (heading && heading[1].length <= 3) {
        requirement = undefined;
        scenario = undefined;
      }
    }
    if (scenario) scenario.body += line + "\n";
  }
  for (const item of scenarios) item.body = item.body.trim();
  if (scenarios.length === 0) throw new Error("No named OpenSpec scenarios are available for verification planning.");
  return scenarios;
}

function sameScenario(a, b) {
  return a.requirement === b.requirement && a.name === b.name && a.body === b.body;
}

function digest(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

export async function readFrozenChecks(buildDir, identity) {
  if (identity.path !== "checks.json") throw new Error("Invalid path for frozen acceptance checks.");
  const bytes = await readFile(join(buildDir, identity.path));
  if (digest(bytes) !== identity.digest) throw new Error("The frozen acceptance checks differ from their recorded digest.");
  const plan = JSON.parse(bytes);
  if (plan.version !== 1) throw new Error("Unsupported frozen acceptance check version.");
  return plan;
}

function coversOutcome(steps) {
  return steps.some(({ action, expectError }) => action.startsWith("assert-") || (action === "call" && expectError));
}

function validateSteps(steps, scenario, flow = { saved: new Map(), called: false, page: false, generation: 0 }) {
  for (const step of steps) {
    if (step.action === "call") {
      for (const { result } of step.fromResults ?? []) {
        if (!flow.saved.has(result)) throw new Error(`${scenario.name}: no earlier call saved result ${result}.`);
      }
      if (step.saveAs) {
        if (flow.saved.has(step.saveAs)) throw new Error(`${scenario.name}: duplicate result name ${step.saveAs}.`);
        flow.saved.set(step.saveAs, flow.generation);
      }
      flow.called = true;
    } else if (step.action === "assert-result") {
      if (step.result ? flow.saved.get(step.result) !== flow.generation : !flow.called) {
        throw new Error(`${scenario.name}: a result assertion needs an operation call against the current process.`);
      }
    } else if (step.action === "open") {
      flow.page = true;
    } else if (step.action === "restart") {
      flow.page = false;
      flow.called = false;
      flow.generation += 1;
    } else if (!flow.page) {
      throw new Error(`${scenario.name}: ${step.action} needs an open browser page.`);
    }
  }
  return flow;
}

function freshCase(scenario, steps, inherited = false) {
  validateSteps(steps, scenario);
  if (!coversOutcome(steps)) throw new Error(`${scenario.name}: specify an observable assertion.`);
  return { scenario, steps, ...(inherited && { inherited: true }) };
}

function baseScenarios(base, retained) {
  if (!base) return [];
  const scenarios = extractScenarios(base.spec);
  for (const item of retained?.cases ?? []) {
    if (!scenarios.some(scenario => sameScenario(scenario, item.scenario))) scenarios.push(item.scenario);
  }
  return scenarios.map((scenario, index) => {
    const matches = retained?.cases.filter(item => item.steps && sameScenario(scenario, item.scenario)) ?? [];
    return { ...scenario, id: `B${index + 1}`, retainedChecks: matches.map(item => item.steps) };
  });
}

function scenarioById(scenarios, id) {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) throw new Error(`Acceptance plan references unknown scenario ${id}.`);
  return scenario;
}

function withBrowserObservations(scenario) {
  const observations = browserOutcomes(scenario).map(outcome => outcome.description);
  return observations.length ? { ...scenario, browserObservations: observations } : scenario;
}

function missingBrowserOutcomes(scenario, steps) {
  return browserOutcomes(scenario).filter(outcome => !outcome.covered(steps));
}

function buildCases(plan, scenarios, prior) {
  const cases = plan.checks.map(({ scenario, steps }) => freshCase(scenarioById(scenarios, scenario), steps));
  const changes = (plan.baseChanges ?? []).map(change => {
    const { retainedChecks, ...baseScenario } = scenarioById(prior, change.baseScenario);
    const scenario = scenarioById(scenarios, change.scenario);
    if (scenarios.some(item => sameScenario(item, baseScenario))) {
      throw new Error(`Acceptance plan cannot replace an unchanged base scenario: ${baseScenario.name}.`);
    }
    return { baseScenario, scenario, reason: change.reason };
  });
  if (new Set(changes.map(change => change.baseScenario.id)).size !== changes.length) {
    throw new Error("Acceptance plan replaces the same base scenario more than once.");
  }

  for (const { scenario, steps } of plan.baseChecks ?? []) {
    const { retainedChecks, ...baseScenario } = scenarioById(prior, scenario);
    if (changes.some(change => change.baseScenario.id === scenario)) {
      throw new Error(`Acceptance plan replaces and also tests the prior expectation for ${baseScenario.name}.`);
    }
    if (retainedChecks.length && !missingBrowserOutcomes(baseScenario, retainedChecks.flat()).length) {
      throw new Error(`Reuse the retained checks for ${baseScenario.name}.`);
    }
    cases.push(freshCase(baseScenario, steps, true));
  }

  for (const { retainedChecks, ...scenario } of prior) {
    if (changes.some(change => change.baseScenario.id === scenario.id)) continue;
    if (retainedChecks.length) {
      const current = scenarios.find(item => sameScenario(item, scenario)) ?? scenario;
      for (const steps of retainedChecks) {
        const matches = cases.some(item => sameScenario(item.scenario, current)
          && JSON.stringify(item.steps) === JSON.stringify(steps));
        if (!matches) cases.push(freshCase(current, steps, true));
      }
    }
  }

  for (const { scenario: id, baseSteps, candidateSteps } of plan.transitions ?? []) {
    const scenario = scenarioById(scenarios, id);
    const flow = validateSteps(baseSteps, scenario);
    validateSteps(candidateSteps, scenario, { ...flow, page: false, called: false, generation: flow.generation + 1 });
    if (!baseSteps.some(step => (step.action === "click" && step.role === "button")
      || (step.action === "call" && step.effect === "write" && !step.expectError))) {
      throw new Error(`${scenario.name}: a transition must write data through the base package.`);
    }
    if (!coversOutcome(candidateSteps)) throw new Error(`${scenario.name}: assert the outcome after the upgrade.`);
    cases.push({ scenario, baseSteps, candidateSteps });
  }

  for (const scenario of prior) {
    if (!changes.some(change => change.baseScenario.id === scenario.id)
        && !cases.some(item => sameScenario(item.scenario, scenario))) {
      throw new Error(`Acceptance plan must preserve or explicitly replace the base scenario ${scenario.name}.`);
    }
  }
  for (const scenario of scenarios) {
    if (!cases.some(item => item.scenario.id === scenario.id && sameScenario(item.scenario, scenario))) {
      throw new Error(`Acceptance plan does not cover scenario ${scenario.name}.`);
    }
  }
  return { cases, changes };
}

function browserDiagnostics(cases, scenarios, prior, changes) {
  const checked = [
    ...scenarios,
    ...prior.filter(scenario => !scenarios.some(item => sameScenario(item, scenario))
      && !changes.some(change => change.baseScenario.id === scenario.id)),
  ];
  return checked.flatMap(scenario => {
    const steps = cases.filter(item => sameScenario(item.scenario, scenario))
      .flatMap(item => item.steps ?? item.candidateSteps);
    return missingBrowserOutcomes(scenario, steps).map(outcome => ({
      code: "missing-browser-assertion",
      scenario: scenario.name,
      message: `To verify this scenario, ${outcome.description}.`,
    }));
  });
}

export async function deriveVerification({ buildDir, planner, base }) {
  const specBytes = await readFile(join(buildDir, "spec.md"));
  const spec = specBytes.toString("utf8");
  const scenarios = extractScenarios(spec);
  const retained = base?.checks && await readFrozenChecks(base.buildDir, base.checks);
  const prior = baseScenarios(base && { spec: base.spec.toString("utf8") }, retained);
  const plan = verificationPlanSchema.parse(await planner.plan({
    spec, scenarios: scenarios.map(withBrowserObservations),
    ...(base && { base: {
      spec: base.spec.toString("utf8"), scenarios: prior.map(withBrowserObservations), revisionId: base.revisionId,
    } }),
  }));

  if (plan.status !== "planned") {
    const scenario = scenarioById([...scenarios, ...prior], plan.scenario);
    if (plan.status === "needs-clarification") {
      return { status: plan.status, scenario: scenario.name, question: plan.question };
    }
    return {
      status: "failed",
      diagnostics: [{ code: "unsupported-scenario", scenario: scenario.name, message: plan.reason }],
      message: `${scenario.name}: ${plan.reason}`,
    };
  }
  if (base && !plan.transitions?.length) throw new Error("Update verification requires a transition on data created by the base package.");
  if (!base && plan.transitions?.length) throw new Error("A new build cannot have base-package transitions.");
  const { cases, changes } = buildCases(plan, scenarios, prior);
  const diagnostics = browserDiagnostics(cases, scenarios, prior, changes);
  if (diagnostics.length) {
    return {
      status: "failed", diagnostics,
      message: diagnostics.map(({ scenario, message }) => `${scenario}: ${message}`).join("\n"),
    };
  }
  const frozen = {
    version: 1,
    specDigest: digest(specBytes),
    ...(base && {
      base: { revisionId: base.revisionId, specDigest: digest(base.spec), checkDigest: base.checks?.digest },
    }),
    changes,
    cases,
  };
  const bytes = `${JSON.stringify(frozen, null, 2)}\n`;
  const identity = {
    path: "checks.json",
    digest: digest(bytes),
    specDigest: frozen.specDigest,
    ...(base?.checks && { baseCheckDigest: base.checks.digest }),
    coverage: cases.map(({ scenario, inherited, baseSteps }, index) => ({
      check: index + 1, scenario: scenario.name, scenarioId: scenario.id,
      phase: baseSteps ? "transition" : inherited ? "retained" : "candidate",
    })),
  };
  await writeFile(join(buildDir, identity.path), bytes, { mode: 0o600, flag: "wx" });
  return { status: "planned", checks: identity };
}
