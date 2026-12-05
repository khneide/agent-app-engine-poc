import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { browserOutcomes, hexColor, scopedTableOutcome } from "./verification-browser-outcomes.mjs";
import { mutationOutcomes, sameCollectionSource } from "./verification-mutation-outcomes.mjs";
import { notFoundOutcome } from "./verification-not-found.mjs";
import { sortClarification } from "./verification-sort-contract.mjs";

const text = z.string().min(1).max(4000);
const id = z.string().regex(/^[SB][1-9]\d*$/);
const path = text.refine(value => /^\/(?!\/)/.test(value) && !/[\\\s#]/.test(value),
  "Use an absolute app path such as / or /mcp, on the app's own origin.");
const fieldPath = z.array(z.union([text, z.number().int().nonnegative()])).max(20);
const count = z.number().int().nonnegative().max(1000);
const rowScope = z.strictObject({ table: text.optional(), index: count });
const assertionRowScope = z.union([rowScope, z.strictObject({ table: text.optional(), text })]);
const textRole = z.enum(["alert", "heading", "region", "status", "cell", "rowheader", "button", "link"]);
const comparison = z.enum(["equals", "contains"]);
const action = (name, fields = {}) => z.strictObject({ action: z.literal(name), ...fields });

const step = z.discriminatedUnion("action", [
  action("call", {
    operation: text, effect: z.enum(["read", "write"]), arguments: z.record(z.string(), z.json()),
    endpoint: path.optional(), expectError: z.boolean().optional(), saveAs: text.optional(),
    expectNotFound: z.strictObject({
      argument: text, representation: z.enum(["either", "tool-error", "structured-result"]),
      expected: z.json().optional(),
    }).optional(),
    fromResults: z.array(z.strictObject({ argument: text, result: text, path: fieldPath })).max(20).optional(),
  }),
  action("open", { path }),
  action("fill", { label: text, value: z.string().max(4000) }),
  action("select", { label: text, option: text }),
  action("check", { label: text, checked: z.boolean() }),
  action("click", { role: z.enum(["button", "link"]), name: text, row: rowScope.optional() }),
  action("assert-result", { result: text.optional(), path: fieldPath.optional(), comparison, expected: z.json() }),
  action("assert-count", { result: text.optional(), path: fieldPath.optional(), expected: count }),
  action("assert-collection-change", {
    before: text, after: text, path: fieldPath.optional(), identity: fieldPath.min(1).optional(),
    removed: count, minRemaining: count.optional(), ordered: z.boolean().optional(),
    target: z.strictObject({ result: text, path: fieldPath }).optional(),
  }).refine(step => !step.target || (step.identity && step.removed === 1),
    "A target requires an identity path and exactly one removal."),
  action("snapshot-table", {
    name: text.optional(), path: path.optional(), saveAs: text,
    allowMissing: z.boolean().optional(), expectedCount: count.optional(),
  }),
  action("begin-confirmation", {
    name: text, role: z.enum(["button", "link"]).optional(), row: rowScope.optional(),
    dialog: text.optional(), message: text.optional(),
  }),
  action("respond-confirmation", { response: z.enum(["accept", "dismiss"]), name: text.optional() }),
  action("assert-visible", { text, count: count.optional() }),
  action("assert-text", {
    role: textRole, name: text.optional(), comparison, expected: text, row: assertionRowScope.optional(),
  }),
  action("assert-value", { label: text, expected: z.string().max(4000) }),
  action("assert-color", {
    text: text.optional(),
    target: z.strictObject({ role: textRole.or(z.literal("img")), name: text }).optional(),
    expected: z.string().regex(hexColor, "Use an RGB hex color such as #123456."),
    property: z.enum(["color", "background-color"]).optional(),
    row: assertionRowScope.optional(),
  }).refine(step => Boolean(step.text) !== Boolean(step.target),
    "Select the element with exact text or a named role target."),
  action("assert-table", {
    name: text.optional(), comparison, rows: z.array(z.array(text)).max(1000),
    columns: z.array(text).min(1).max(100).optional(),
    cellComparison: z.literal("contains").optional(),
    allowMissing: z.boolean().optional(),
  }).refine(step => !step.allowMissing || (step.comparison === "equals" && step.rows.length === 0),
    "An absent table can only represent an empty listing.")
    .refine(step => !step.columns || (new Set(step.columns).size === step.columns.length
      && step.rows.every(row => row.length === step.columns.length)),
    "Name each selected column once and give every expected row one value per selected column.")
    .refine(step => !step.cellComparison || (!step.columns && step.comparison === "equals"
      && step.rows.every(row => row.length > 0)),
    "Cell subsets require ordered row equality, at least one expected cell per row, and no selected columns."),
  action("restart"),
]);
const steps = z.array(step).min(1).max(100);
const fresh = z.strictObject({ scenario: id, steps });
const transition = z.strictObject({ scenario: id, baseSteps: steps, candidateSteps: steps });
const baseChange = z.strictObject({ baseScenario: id, scenario: id, reason: text });
const transitions = z.array(transition).max(100);
const maxPlanningAttempts = 2;

const planned = z.strictObject({
  status: z.literal("planned"),
  checks: z.array(fresh).max(100),
  baseChecks: z.array(fresh).max(100).optional(),
  baseChanges: z.array(baseChange).max(100).optional(),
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

const sectionSchemas = { checks: fresh, baseChecks: fresh, baseChanges: baseChange, transitions: transition };
const selectorName = section => section === "baseChanges" ? "baseScenario" : "scenario";

export function verificationCorrectionSchema(sections = Object.keys(sectionSchemas)) {
  const groups = Object.fromEntries(sections.map(section => {
    const entry = sectionSchemas[section].omit({ [selectorName(section)]: true });
    return [section, z.array(z.strictObject({ scenario: id, entries: z.array(entry).max(100) })).max(100).optional()];
  }));
  return z.discriminatedUnion("status", [z.strictObject({ status: z.literal("corrected"), ...groups }), ...unresolved]);
}

function extractSpec(spec) {
  const scenarios = [];
  const requirements = [];
  const context = [];
  let fence, requirement, scenario, section;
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
        requirement = { name: newRequirement[1].trim(), text: "" };
        requirements.push(requirement);
        scenario = undefined;
        continue;
      } else if (newScenario && requirement) {
        requirement.text = requirement.text.trim();
        scenario = { id: `S${scenarios.length + 1}`, requirement: requirement.name, requirementText: requirement.text,
          name: newScenario[1].trim(), body: "" };
        scenarios.push(scenario);
        continue;
      } else if (heading && heading[1].length <= 3) {
        requirement = undefined;
        scenario = undefined;
        section = { heading: heading[2].trim(), text: "" };
        context.push(section);
        continue;
      }
    }
    if (scenario) scenario.body += line + "\n";
    else if (requirement) requirement.text += line + "\n";
    else if (section) section.text += line + "\n";
  }
  for (const item of scenarios) item.body = item.body.trim();
  if (scenarios.length === 0) throw new Error("No named OpenSpec scenarios are available for verification planning.");
  for (const item of [...requirements, ...context]) item.text = item.text.trim();
  return { scenarios, requirements, context: context.filter(section => section.text) };
}

export function extractScenarios(spec) {
  return extractSpec(spec).scenarios;
}

function sameScenarioText(a, b) {
  return a.requirement === b.requirement && a.name === b.name && a.body === b.body;
}

function sameScenario(a, b) {
  return a.requirementText === b.requirementText && sameScenarioText(a, b);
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
  return steps.some(({ action, expectError, expectNotFound }) =>
    action.startsWith("assert-") || (action === "call" && (expectError || expectNotFound)));
}

class PlanRejection extends Error {
  constructor(diagnostics, targets) {
    super(diagnostics.map(({ message }) => message).join("\n"));
    this.diagnostics = diagnostics;
    this.targets = targets;
  }
}

export class VerificationPlannerError extends Error {
  constructor(stage, code, message, { correctable = false } = {}) {
    super(message);
    this.diagnostic = { stage, code, message };
    this.correctable = correctable;
  }
}

function scenarioDiagnostic(code, scenario, message) {
  return { code, scenarioId: scenario.id, scenario: scenario.name, message };
}

function rejectScenarioCheck(scenario, detail) {
  throw new PlanRejection([scenarioDiagnostic("invalid-scenario-check", scenario, `${scenario.name}: ${detail}`)]);
}

function validateSteps(steps, scenario, flow = { saved: new Map(), generation: 0 }) {
  const reject = detail => rejectScenarioCheck(scenario, detail);
  function save(step) {
    if (!step.saveAs) return;
    if (flow.saved.has(step.saveAs)) reject(`duplicate result name ${step.saveAs}.`);
    flow.saved.set(step.saveAs, { step, generation: flow.generation, order: flow.saved.size });
  }
  for (const step of steps) {
    if (flow.confirming && !["call", "snapshot-table", "respond-confirmation", "assert-result",
      "assert-count", "assert-collection-change"].includes(step.action)) {
      reject(`${step.action} cannot run while a browser confirmation is open.`);
    }
    if (step.action === "call") {
      if (flow.confirming && step.effect !== "read") reject("only observe state while a browser confirmation is open.");
      if (step.expectNotFound) {
        const { argument, representation, expected } = step.expectNotFound;
        if (step.expectError !== undefined) reject("choose expectNotFound or expectError for a call.");
        if (!(Object.hasOwn(step.arguments, argument) || step.fromResults?.some(input => input.argument === argument))) {
          reject(`expectNotFound must identify a supplied argument on ${step.operation}.`);
        }
        if (representation === "either" && expected !== undefined) {
          reject("an exact not-found payload requires a representation.");
        }
      }
      for (const { result } of step.fromResults ?? []) {
        if (!flow.saved.has(result)) reject(`no earlier call or table snapshot saved result ${result}.`);
      }
      save(step);
      flow.lastCall = step;
    } else if (step.action === "assert-result" || step.action === "assert-count") {
      if (step.result ? flow.saved.get(step.result)?.generation !== flow.generation : !flow.lastCall) {
        reject("a result assertion needs an operation call against the current process or a current table snapshot.");
      }
      const source = step.result ? flow.saved.get(step.result)?.step : flow.lastCall;
      if (step.action === "assert-count" && !sameCollectionSource(source, source)) {
        reject("an exact count assertion needs a successful read or a table snapshot.");
      }
    } else if (step.action === "assert-collection-change") {
      const before = flow.saved.get(step.before);
      const after = flow.saved.get(step.after);
      if (step.before === step.after || !sameCollectionSource(before?.step, after?.step)
          || after.generation !== flow.generation || before.order >= after.order) {
        reject("a collection change needs distinct before and current after observations of the same collection.");
      }
      const target = step.target && flow.saved.get(step.target.result);
      if (step.target && (!target || target.step.expectError || target.step.expectNotFound)) reject("the target identity needs an earlier successful observation.");
    } else if (step.action === "open") {
      flow.pagePath = step.path;
    } else if (step.action === "restart") {
      flow.pagePath = undefined;
      flow.lastCall = undefined;
      flow.generation += 1;
    } else if (!flow.pagePath) {
      reject(`${step.action} needs an open browser page.`);
    } else if (step.action === "snapshot-table") {
      if (flow.confirming && !step.path) reject("a pending browser confirmation needs a separate snapshot-table path.");
      save({ ...step, sourcePath: step.path ?? flow.pagePath });
    } else if (step.action === "begin-confirmation") {
      flow.confirming = true;
    } else if (step.action === "respond-confirmation") {
      if (!flow.confirming) reject("respond-confirmation needs an open confirmation.");
      flow.confirming = false;
    }
  }
  if (flow.confirming) reject("respond to the open browser confirmation before the check ends.");
  return flow;
}

function freshCase(scenario, steps, inherited = false) {
  validateSteps(steps, scenario);
  if (!coversOutcome(steps)) rejectScenarioCheck(scenario, "specify an observable assertion.");
  return { scenario, steps, ...(inherited && { inherited: true }) };
}

function classifyPriorScenarios(baseScenarios, retained, current) {
  const scenarios = baseScenarios.map(scenario => ({ ...scenario, retainedChecks: [] }));
  for (const item of retained?.cases ?? []) {
    // Original frozen v1 cases have no requirement prose. Resolve their
    // contract from the accepted base when the original scenario still exists.
    const { scenario: historical } = item;
    let scenario = scenarios.find(candidate => historical.requirementText === undefined
      ? sameScenarioText(candidate, historical) : sameScenario(candidate, historical));
    if (!scenario) {
      scenario = { ...historical, retainedChecks: [] };
      scenarios.push(scenario);
    }
    if (steps.safeParse(item.steps).success) {
      try {
        scenario.retainedChecks.push(freshCase(scenario, item.steps, true).steps);
      } catch (error) {
        if (!(error instanceof PlanRejection)) throw error;
      }
    }
  }
  return scenarios.map((scenario, index) => {
    const currentScenario = current.find(candidate => sameScenario(candidate, scenario));
    const missing = missingOutcomes(scenario, scenario.retainedChecks.map(steps => ({ steps })));
    return { ...scenario, id: `B${index + 1}`, currentScenario, missing,
      covered: scenario.retainedChecks.length > 0 && missing.length === 0 };
  });
}

function scenarioById(scenarios, id) {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) {
    throw new PlanRejection([{
      code: "unknown-scenario", scenarioId: id, message: `Acceptance plan references unknown scenario ${id}.`,
    }]);
  }
  return scenario;
}

function missingOutcomes(scenario, cases) {
  const browserSteps = cases.flatMap(item => item.steps ?? item.candidateSteps);
  return [
    ...browserOutcomes(scenario).filter(outcome => !outcome.covered(browserSteps))
      .map(outcome => ({ ...outcome, code: "missing-browser-assertion", key: "browserObservations" })),
    ...mutationOutcomes(scenario).filter(outcome => !cases.some(item =>
      outcome.covered(item.steps ?? item.candidateSteps, item.baseSteps)))
      .map(outcome => ({ ...outcome, code: "missing-mutation-assertion", key: "mutationObservations" })),
  ];
}

function describesBaseData(scenario) {
  return /\b(?:base|earlier|previous|prior|original|older) (?:app|package|revision|version)\b|\b(?:after|across|through) (?:the |an )?(?:update|upgrade)\b/i
    .test(scenario.body);
}

function writesData(steps) {
  return steps.some(step => (step.action === "click" && step.role === "button")
    || (step.action === "respond-confirmation" && step.response === "accept")
    || (step.action === "call" && step.effect === "write" && !step.expectError && !step.expectNotFound));
}

function planningScope(scenarios, prior) {
  const inherited = new Map(prior.filter(item => item.currentScenario).map(item => [item.currentScenario.id, item]));
  const current = scenarios.filter(item => !inherited.get(item.id)?.covered);
  const carried = prior.filter(item => !item.currentScenario);
  // A maintenance revision can have no new upgrade scenario. In that case an
  // already covered behavior on saved data can supply the required transition.
  const covered = scenarios.filter(item => inherited.get(item.id)?.covered);
  const fallback = !current.some(describesBaseData) && (covered.find(describesBaseData)
    ?? covered.find(item => inherited.get(item.id).retainedChecks.some(writesData))
    ?? (!current.length ? covered[0] : undefined));
  return {
    current, inherited, carried, fallback,
    baseChecks: carried.filter(item => !item.covered),
    transitionTargets: fallback ? [...current, fallback] : current,
  };
}

function requireScope(allowed, scenario, message) {
  if (!allowed.some(item => item.id === scenario.id)) {
    throw new PlanRejection([scenarioDiagnostic("outside-planning-scope", scenario, `${scenario.name}: ${message}`)]);
  }
  return scenario;
}

function buildCases(plan, scenarios, prior, scope, base) {
  const rejections = [];
  if (base && !plan.transitions?.length) {
    const upgrades = scope.transitionTargets.filter(describesBaseData);
    const [scenario] = upgrades.length === 1 ? upgrades : scope.transitionTargets.length === 1 ? scope.transitionTargets : [];
    rejections.push(new PlanRejection([{
      code: "missing-transition", message: "Update verification requires a transition on data created by the base package.",
    }], scenario && [{ section: "transitions", scenario: scenario.id }]));
  }
  function validateEntry(section, scenario, index, validate) {
    try {
      return [validate()];
    } catch (error) {
      if (!(error instanceof PlanRejection)) throw error;
      error.targets = [{ section, scenario, index }];
      rejections.push(error);
      return [];
    }
  }

  const cases = plan.checks.flatMap(({ scenario: id, steps }, index) => validateEntry("checks", id, index, () => {
    const scenario = requireScope(scope.current, scenarioById(scenarios, id), "reuse the retained checks for this scenario.");
    return freshCase(scenario, steps);
  }));
  const replaced = new Set();
  const changes = (plan.baseChanges ?? []).flatMap((change, index) => validateEntry("baseChanges", change.baseScenario, index, () => {
    const { currentScenario, scenario: baseScenario } = priorDetails(scenarioById(prior, change.baseScenario));
    const scenario = scenarioById(scenarios, change.scenario);
    if (currentScenario) {
      rejectScenarioCheck(baseScenario, "reuse the unchanged base scenario.");
    }
    if (replaced.has(baseScenario.id)) rejectScenarioCheck(baseScenario, "replace the base expectation only once.");
    replaced.add(baseScenario.id);
    return { baseScenario, scenario, reason: change.reason };
  }));

  for (const [index, { scenario, steps }] of (plan.baseChecks ?? []).entries()) {
    cases.push(...validateEntry("baseChecks", scenario, index, () => {
      const item = requireScope(scope.baseChecks, scenarioById(prior, scenario),
        "reuse the retained checks or cover the matching current scenario.");
      const { scenario: baseScenario } = priorDetails(item);
      if (replaced.has(scenario)) {
        rejectScenarioCheck(baseScenario, "remove the separate base check for this replaced expectation.");
      }
      return freshCase(baseScenario, steps, true);
    }));
  }

  for (const item of prior) {
    const { retainedChecks, currentScenario, scenario } = priorDetails(item);
    if (replaced.has(scenario.id)) continue;
    const target = currentScenario ?? scenario;
    for (const steps of retainedChecks) {
      const matches = cases.some(item => item.scenario.id === target.id
        && JSON.stringify(item.steps) === JSON.stringify(steps));
      if (!matches) cases.push(freshCase(target, steps, true));
    }
  }

  for (const [index, { scenario: id, baseSteps, candidateSteps }] of (plan.transitions ?? []).entries()) {
    cases.push(...validateEntry("transitions", id, index, () => {
      const scenario = requireScope(scope.transitionTargets, scenarioById(scenarios, id),
        "use a current worklist scenario or the supplied transition scenario for the upgrade check.");
      const flow = validateSteps(baseSteps, scenario);
      validateSteps(candidateSteps, scenario, { ...flow, pagePath: undefined, lastCall: undefined, generation: flow.generation + 1 });
      if (!writesData(baseSteps)) {
        rejectScenarioCheck(scenario, "a transition must write data through the base package.");
      }
      if (!coversOutcome(candidateSteps)) rejectScenarioCheck(scenario, "assert the outcome after the upgrade.");
      return { scenario, baseSteps, candidateSteps };
    }));
  }

  const missingBase = prior.filter(scenario => !replaced.has(scenario.id)
    && !cases.some(item => sameScenario(item.scenario, scenario)));
  const missingCurrent = scenarios.filter(scenario => !cases.some(item => item.scenario.id === scenario.id
    && sameScenario(item.scenario, scenario)));
  const outcomeIssues = [
    ...outcomeDiagnostics(cases, scenarios, prior, changes),
    ...contractScopeDiagnostics(plan, scenarios, prior),
  ];
  const diagnostics = [
    ...rejections.flatMap(error => error.diagnostics),
    ...missingBase.map(scenario => scenarioDiagnostic("missing-base-scenario-coverage", scenario,
      `Acceptance plan must preserve or explicitly replace the base scenario ${scenario.name}.`)),
    ...missingCurrent.map(scenario => scenarioDiagnostic("missing-scenario-coverage", scenario,
      `Acceptance plan does not cover scenario ${scenario.name}. Add a check or transition for ${scenario.id}.`)),
    ...outcomeIssues,
  ];
  if (diagnostics.length) {
    if (rejections.some(error => !error.targets)) throw new PlanRejection(diagnostics);
    const invalidEntries = rejections.flatMap(error => error.targets);
    const currentTargets = [...missingCurrent.map(({ id }) => id), ...outcomeIssues.map(issue => issue.scenarioId)]
      .filter(id => id.startsWith("S")).map(id => {
        const scenario = scenarios.find(item => item.id === id);
        const alreadyTransition = plan.transitions?.some(item => item.scenario === id);
        const missingUpgrade = base && describesBaseData(scenario) && missingCurrent.includes(scenario);
        return { section: alreadyTransition || missingUpgrade ? "transitions" : "checks", scenario: id };
      });
    const baseTargets = [...missingBase, ...prior.filter(item => outcomeIssues.some(issue => issue.scenarioId === item.id))]
      .filter(item => !item.currentScenario).flatMap(({ id }) => [
        { section: "baseChecks", scenario: id }, { section: "baseChanges", scenario: id },
      ]);
    // Keep valid siblings when replacing the specific invalid entries can supply the missing coverage.
    const coverageTargets = [...currentTargets, ...baseTargets].filter(target => !invalidEntries.some(item =>
      item.section === target.section && item.scenario === target.scenario));
    throw new PlanRejection(diagnostics, [...invalidEntries, ...coverageTargets]);
  }
  return { status: "planned", cases, changes };
}

function priorDetails({ retainedChecks, currentScenario, missing, covered, ...scenario }) {
  return { retainedChecks, currentScenario, missing, covered, scenario };
}

function contractScopeDiagnostics(plan, scenarios, prior) {
  // Validate the scope of newly drafted checks. Previously frozen checks are replayed as written.
  const submitted = Object.groupBy([...plan.checks, ...(plan.baseChecks ?? []), ...(plan.transitions ?? [])],
    item => item.scenario);
  return [...scenarios, ...prior].filter(scenario => submitted[scenario.id]).flatMap(scenario => {
    const steps = submitted[scenario.id].flatMap(item => item.steps ?? item.candidateSteps);
    return [
      ["missing-not-found-assertion", notFoundOutcome(scenario)],
      ["overly-specific-table-assertion", scopedTableOutcome(scenario)],
    ].filter(([, outcome]) => outcome && !outcome.covered(steps)).map(([code, outcome]) =>
      scenarioDiagnostic(code, scenario, `${scenario.name}: ${outcome.description}.`));
  });
}

function outcomeDiagnostics(cases, scenarios, prior, changes) {
  const checked = [
    ...scenarios,
    ...prior.filter(scenario => !scenarios.some(item => sameScenario(item, scenario))
      && !changes.some(change => change.baseScenario.id === scenario.id)),
  ];
  return checked.flatMap(scenario => {
    const matching = cases.filter(item => sameScenario(item.scenario, scenario));
    if (!matching.length) return [];
    return missingOutcomes(scenario, matching).map(outcome => scenarioDiagnostic(outcome.code,
      scenario, `${scenario.name}: ${outcome.description}.`));
  });
}

function validateDraft(draft, scenarios, prior, base, scope) {
  const parsed = verificationPlanSchema.safeParse(draft);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    const targets = draft?.status === "planned" && issues.map(({ path: [section, index] }) => {
      const scenario = draft[section]?.[index]?.[selectorName(section)];
      return Number.isInteger(index) && typeof scenario === "string" && { section, scenario, index };
    });
    throw new PlanRejection(issues.map(({ path, message }) => ({
      code: "invalid-plan-shape", message: path.length ? `${path.join(".")}: ${message}` : message,
    })), targets && targets.every(Boolean) ? targets : undefined);
  }
  const plan = parsed.data;
  if (plan.status !== "planned") {
    const scenario = requireScope([...scope.transitionTargets, ...scope.carried],
      scenarioById([...scenarios, ...prior], plan.scenario), "this scenario already has retained coverage.");
    if (plan.status === "needs-clarification") {
      return { status: plan.status, scenario: scenario.name, question: plan.question };
    }
    return {
      status: "failed",
      diagnostics: [{ code: "unsupported-scenario", scenario: scenario.name, message: plan.reason }],
      message: `${scenario.name}: ${plan.reason}`,
    };
  }
  if (!base && plan.transitions?.length) {
    throw new PlanRejection([{
      code: "unexpected-transition", message: "A new build cannot have base-package transitions.",
    }]);
  }
  return buildCases(plan, scenarios, prior, scope, base);
}

function correctionDiagnostic(diagnostic, scenarios, prior) {
  if (!diagnostic.scenarioId) return diagnostic;
  const current = scenarios.find(scenario => scenario.id === diagnostic.scenarioId);
  const named = prior.filter(scenario => scenario.id === diagnostic.scenarioId
    || scenario.currentScenario?.id === diagnostic.scenarioId || scenario.name === current?.name);
  const related = named.length ? named : prior.filter(scenario => scenario.requirement === current?.requirement);
  if (!related.length) return diagnostic;
  const relatedBaseScenarios = related.map(({ id, name, retainedChecks }) => ({
    scenarioId: id, name, retainedCheckCount: retainedChecks.length,
  }));
  return { ...diagnostic, relatedBaseScenarios };
}

function plannerScenario({ requirementText, ...scenario }, missing = missingOutcomes({ ...scenario, requirementText }, [])) {
  const contract = { ...scenario, requirementText };
  const observations = Object.fromEntries(Object.entries(Object.groupBy(missing, outcome => outcome.key))
    .map(([key, items]) => [key, items.map(item => item.description)]));
  const confirmationExample = missing.find(outcome => outcome.example)?.example;
  const scopedTable = scopedTableOutcome(contract);
  if (scopedTable) (observations.browserObservations ??= []).push(scopedTable.description);
  const notFound = notFoundOutcome(contract);
  if (notFound) observations.mcpObservations = [notFound.description];
  return { ...scenario, ...observations, ...(confirmationExample && { confirmationExample }) };
}

function priorOperations(prior) {
  const operations = new Map();
  for (const item of prior) {
    for (const step of item.retainedChecks.flat()) {
      if (step.action !== "call") continue;
      const { operation, effect, endpoint } = step;
      const args = [...new Set([...Object.keys(step.arguments), ...(step.fromResults ?? []).map(input => input.argument)])].sort();
      const signature = { operation, effect, ...(endpoint && { endpoint }), arguments: args };
      operations.set(JSON.stringify(signature), signature);
    }
  }
  return [...operations.values()];
}

function planningInput(spec, current, baseSpec, base, prior, scope) {
  if (!base) {
    // First builds need every scenario. The complete source supplies the
    // scenario bodies and contracts once, while the index supplies IDs.
    return { spec, scenarios: current.scenarios.map(scenario => {
      const { body, ...index } = plannerScenario(scenario);
      return index;
    }) };
  }
  const requirements = current.requirements;
  const earlierRequirements = [...baseSpec.requirements];
  for (const scenario of scope.carried) {
    if (scenario.requirementText !== undefined && !earlierRequirements.some(({ name, text }) =>
      name === scenario.requirement && text === scenario.requirementText)) {
      earlierRequirements.push({ name: scenario.requirement, text: scenario.requirementText });
    }
  }
  const differentRequirements = earlierRequirements.filter(({ name, text }) => !requirements.some(requirement =>
    requirement.name === name && requirement.text === text))
    .map((requirement, index) => ({ id: `R${index + 1}`, ...requirement }));
  return {
    context: current.context,
    requirements,
    scenarios: scope.current.map(scenario => plannerScenario(scenario, scope.inherited.get(scenario.id)?.missing)),
    coverage: Object.fromEntries(current.scenarios.map(({ id }) => [id,
      scope.inherited.get(id)?.covered ? "retained" : "needs-check"])),
    ...(scope.fallback && { transitionScenario: plannerScenario(scope.fallback) }),
    base: {
      revisionId: base.revisionId,
      context: baseSpec.context.filter(({ heading, text }) => !current.context.some(section =>
        section.heading === heading && section.text === text)),
      requirements: differentRequirements,
      scenarios: scope.carried.map(item => {
        const { scenario, missing } = priorDetails(item);
        const source = differentRequirements.find(({ name, text }) => name === scenario.requirement
          && text === scenario.requirementText);
        return { ...plannerScenario(scenario, missing),
          ...(source && { requirementSource: source.id }) };
      }),
      coverage: Object.fromEntries(prior.map(({ id, currentScenario, covered }) => [id, {
        status: covered ? "retained" : "needs-check", ...(currentScenario && { currentScenario: currentScenario.id }),
      }])),
      operations: priorOperations(prior),
    },
  };
}

function relatedBaseIds(diagnostics) {
  return new Set(diagnostics.flatMap(issue =>
    (issue.relatedBaseScenarios ?? []).map(item => item.scenarioId)));
}

function withRelatedChecks(base, relatedIds, prior) {
  const relatedChecks = Object.fromEntries(prior.filter(({ id, retainedChecks, currentScenario, covered }) =>
    relatedIds.has(id) && retainedChecks.length && (!currentScenario || !covered))
    .map(({ id, retainedChecks }) => [id, retainedChecks]));
  return { ...base, ...(Object.keys(relatedChecks).length && { relatedChecks }) };
}

function relatedCurrentScenarios(earlier, scenarios) {
  const matching = scenarios.filter(scenario => scenario.name === earlier.name || scenario.body === earlier.body);
  return matching.length ? matching : scenarios.filter(scenario => scenario.requirement === earlier.requirement);
}

function correctionTargets(targets, draft, scope, current) {
  if (!targets?.length) return;
  const allowed = { checks: scope.current, baseChecks: scope.baseChecks, baseChanges: scope.carried,
    transitions: scope.transitionTargets };
  const groups = {};
  for (const { section, scenario, index } of targets) {
    const matched = Object.hasOwn(allowed, section) && allowed[section].find(item => item.id === scenario);
    if (!matched) return;
    const entries = draft[section] ?? [];
    const matching = index === undefined
      ? entries.flatMap((entry, index) => entry[selectorName(section)] === scenario ? [index] : [])
      : [index];
    if (section === "baseChanges" && !relatedCurrentScenarios(matched, current.scenarios).length
        && !matching.some(index => current.scenarios.some(item => item.id === entries[index].scenario))) return;
    const selectors = groups[section] ??= new Map();
    const indexes = selectors.get(scenario) ?? [];
    selectors.set(scenario, [...new Set([...indexes, ...matching])].sort((a, b) => a - b));
  }
  return groups;
}

function preserveEmptyConfirmationSnapshot(scenario, targets) {
  if (!scenario.confirmationExample) return scenario;
  const cases = [targets.checks, targets.baseChecks, targets.transitions].flatMap(groups =>
    groups?.filter(group => group.scenario === scenario.id).flatMap(group => group.entries) ?? []);
  const previouslyAllowed = cases.some(({ steps, candidateSteps }) => {
    const actions = steps ?? candidateSteps;
    if (!Array.isArray(actions)) return false;
    const accepted = actions.findLastIndex(step => step?.action === "respond-confirmation" && step.response === "accept");
    return accepted >= 0 && actions.slice(accepted + 1).some(step =>
      step?.action === "snapshot-table" && step.allowMissing === true && step.expectedCount === 0);
  });
  if (!previouslyAllowed) return scenario;
  return { ...scenario, confirmationExample: scenario.confirmationExample.map(step =>
    step.action === "snapshot-table" && step.expectedCount === 0 ? { ...step, allowMissing: true } : step) };
}

function scopedCorrectionInput(input, draft, diagnostics, targets, current, prior, scope) {
  const relatedIds = relatedBaseIds(diagnostics);
  const currentIds = new Set();
  const earlierIds = new Set(relatedIds);
  const requested = Object.fromEntries(Object.entries(targets).map(([section, selectors]) => [section,
    [...selectors].map(([scenario, indexes]) => {
      const entries = indexes.map(index => draft[section][index]);
      (scenario.startsWith("S") ? currentIds : earlierIds).add(scenario);
      for (const entry of section === "baseChanges" ? entries : []) currentIds.add(entry.scenario);
      return { scenario, entries };
    }),
  ]));
  const earlier = prior.filter(item => earlierIds.has(item.id));
  if (targets.baseChanges) {
    for (const item of earlier.filter(item => targets.baseChanges.has(item.id))) {
      for (const scenario of relatedCurrentScenarios(item, current.scenarios)) {
        currentIds.add(scenario.id);
      }
    }
  }
  const affected = current.scenarios.filter(item => currentIds.has(item.id));
  const carried = input.base?.scenarios.filter(item => earlierIds.has(item.id))
    .map(item => preserveEmptyConfirmationSnapshot(item, requested)) ?? [];
  const names = new Set([...affected, ...earlier].map(item => item.requirement));
  const correction = { mode: "scoped", diagnostics, targets: requested };
  const context = {
    context: current.context,
    requirements: current.requirements.filter(item => names.has(item.name)),
    scenarios: affected.map(scenario => preserveEmptyConfirmationSnapshot(
      plannerScenario(scenario, scope.inherited.get(scenario.id)?.missing), requested)),
    correction,
  };
  if (!input.base) return context;
  const operations = priorOperations(earlier);
  return {
    ...context,
    coverage: Object.fromEntries(affected.map(({ id }) => [id, input.coverage[id]])),
    base: withRelatedChecks({
      revisionId: input.base.revisionId,
      context: input.base.context,
      requirements: input.base.requirements.filter(item => earlier.some(scenario =>
        scenario.requirement === item.name && scenario.requirementText === item.text)),
      scenarios: carried,
      coverage: Object.fromEntries(earlier.map(({ id }) => [id, input.base.coverage[id]])),
      ...(targets.transitions && { operations: operations.length ? operations : input.base.operations }),
    }, relatedIds, prior),
  };
}

function correctionInput(input, evidence, targets, current, prior, scope) {
  if (targets) return scopedCorrectionInput(input, evidence.previousDraft, evidence.diagnostics, targets, current, prior, scope);
  const correction = { mode: "replacement", ...evidence };
  if (!input.base) return { ...input, correction };
  return { ...input, base: withRelatedChecks(input.base, relatedBaseIds(evidence.diagnostics), prior), correction };
}

const correctionSchema = verificationCorrectionSchema();

function rejectCorrectionTarget(section, scenario) {
  throw new PlanRejection([{
    code: "outside-correction-scope", scenarioId: scenario,
    message: `Acceptance plan correction cannot change ${scenario} in ${section}.`,
  }]);
}

function applyCorrection(draft, response, targets) {
  const parsed = correctionSchema.safeParse(response);
  if (!parsed.success) {
    throw new PlanRejection(parsed.error.issues.map(({ path, message }) => ({
      code: "invalid-correction-shape", message: path.length ? `${path.join(".")}: ${message}` : message,
    })));
  }
  const { status, ...updates } = parsed.data;
  if (status !== "corrected") {
    if (!Object.values(targets).some(selectors => selectors.has(parsed.data.scenario))) {
      rejectCorrectionTarget("terminal outcome", parsed.data.scenario);
    }
    return parsed.data;
  }
  const merged = { ...draft };
  for (const [section, groups] of Object.entries(updates)) {
    if (!groups?.length) continue;
    const edited = new Set();
    const replacement = new Map();
    const appended = [];
    for (const { scenario, entries } of groups) {
      const positions = targets[section]?.get(scenario);
      if (!positions || edited.has(scenario)) rejectCorrectionTarget(section, scenario);
      edited.add(scenario);
      const revised = entries.map(entry => ({ [selectorName(section)]: scenario, ...entry }));
      if (!positions.length) appended.push(...revised);
      // Extra entries follow the final selected position. Other entries keep their relative order.
      for (const [index, position] of positions.entries()) {
        replacement.set(position, index === positions.length - 1 ? revised.slice(index) : revised.slice(index, index + 1));
      }
    }
    merged[section] = [...(draft[section] ?? []).flatMap((entry, index) => replacement.get(index) ?? [entry]), ...appended];
  }
  return merged;
}

async function freezeChecks({ buildDir, specBytes, base, cases, changes }) {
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

async function retainPlanningEvidence(buildDir, file, evidence) {
  const directory = join(buildDir, "verification-planning");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, file), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600, flag: "wx" });
}

export async function readVerificationSpec(buildDir) {
  const specBytes = await readFile(join(buildDir, "spec.md"));
  const spec = specBytes.toString("utf8");
  const current = extractSpec(spec);
  return { specBytes, spec, current, clarification: sortClarification(current.scenarios) };
}

export async function deriveVerification({ buildDir, planner, base, acceptedSpec, recordModelCall }) {
  const { specBytes, spec, current, clarification } = acceptedSpec ?? await readVerificationSpec(buildDir);
  if (clarification) return clarification;

  const retained = base?.checks && await readFrozenChecks(base.buildDir, base.checks);
  if (retained && retained.specDigest !== digest(base.spec)) {
    throw new Error("The retained base spec differs from the specification exercised by its frozen checks.");
  }
  const baseSpec = base && extractSpec(base.spec.toString("utf8"));
  const prior = classifyPriorScenarios(baseSpec?.scenarios ?? [], retained, current.scenarios);
  const scope = planningScope(current.scenarios, prior);
  const input = planningInput(spec, current, baseSpec, base, prior, scope);

  let correction, targets, latestRejection;
  const started = performance.now();
  for (let attempt = 1; attempt <= maxPlanningAttempts; attempt += 1) {
    const request = correction ? correctionInput(input, correction, targets, current, prior, scope) : input;
    if (correction) await retainPlanningEvidence(buildDir, `correction-request-${attempt}.json`, request);
    let draft, result;
    try {
      draft = await planner.plan(request,
        { elapsedMs: Math.floor(performance.now() - started), attempt, recordModelCall });
      if (correction) {
        await retainPlanningEvidence(buildDir, `correction-${attempt}.json`, {
          mode: request.correction.mode, response: draft ?? null,
        });
      }
      if (targets) draft = applyCorrection(correction.previousDraft, draft, targets);
      result = validateDraft(draft, current.scenarios, prior, base, scope);
    } catch (error) {
      if (error instanceof VerificationPlannerError) {
        const diagnostics = [error.diagnostic];
        if (correction) {
          await retainPlanningEvidence(buildDir, `correction-${attempt}.json`, {
            mode: request.correction.mode, diagnostics,
          });
        }
        if (!error.correctable) return { status: "failed", diagnostics, message: error.message };
        error = new PlanRejection(diagnostics);
      }
      if (!(error instanceof PlanRejection)) throw error;
      latestRejection = error;
      const targetIds = [...new Set(error.targets?.map(target => target.scenario))];
      const scenario = targetIds.length === 1 && [...current.scenarios, ...prior].find(item => item.id === targetIds[0]);
      correction = {
        previousDraft: draft ?? null,
        diagnostics: error.diagnostics.map(diagnostic => correctionDiagnostic(
          !diagnostic.scenarioId && scenario ? { ...diagnostic, scenarioId: scenario.id, scenario: scenario.name } : diagnostic,
          current.scenarios, prior,
        )),
      };
      await retainPlanningEvidence(buildDir, `rejected-${attempt}.json`, correction);
      if (attempt < maxPlanningAttempts) targets = correctionTargets(error.targets, draft, scope, current);
      continue;
    }
    if (result.status !== "planned") return result;
    return freezeChecks({ buildDir, specBytes, base, cases: result.cases, changes: result.changes });
  }
  return { status: "failed", diagnostics: latestRejection.diagnostics, message: latestRejection.message };
}
