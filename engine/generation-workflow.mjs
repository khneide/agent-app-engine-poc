import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Mastra } from "@mastra/core/mastra";
import mastraPackage from "@mastra/core/package.json" with { type: "json" };
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { publishRevision, resolveRevisionBase, writeBuildRecord } from "./build.mjs";
import { createBuilderWorkspace } from "./builder-workspace.mjs";
import { createAttemptVerifier } from "./generation-attempt.mjs";
import { builderPlanSchema, createMastraBuilder, revisionBuilderPlanSchema } from "./mastra-builder.mjs";
import { createMastraVerificationPlanner } from "./mastra-verifier.mjs";
import { deriveVerification, readVerificationSpec } from "./verification-plan.mjs";

const phaseSchema = z.object({ phase: z.enum(["ready", "repair", "done"]) });
const ready = { phase: "ready" };
const repair = { phase: "repair" };
const done = { phase: "done" };

function tasksMarkdown(tasks) {
  return Array.isArray(tasks) ? tasks.map(task => `- [ ] ${task}`).join("\n") : tasks;
}

function checkDiagnostic({ message, verification }) {
  const diagnostic = verification?.stderr.trim() || verification?.stdout.trim() || message?.trim();
  return diagnostic?.replace(/(https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])):\d+\b/g, "$1:[port]");
}

function repairFailure(attempts) {
  const latest = attempts.at(-1);
  const failure = { attempt: latest.number, message: latest.message, verification: latest.verification };
  const previous = attempts.at(-2);
  if (previous) {
    const diagnostic = checkDiagnostic(latest);
    failure.previousAttempt = {
      number: previous.number,
      sameSource: Boolean(latest.sourceDigest && latest.sourceDigest === previous.sourceDigest),
      sameDiagnostic: Boolean(diagnostic && diagnostic === checkDiagnostic(previous)),
    };
  }
  return failure;
}

export async function runGeneration({
  stateDir, buildDir, buildId, runnerPath, maxRepairs, builder, verificationPlanner, baseRevisionId,
}) {
  let activeBuilder, workspace, plan, base, checkAttempt;
  const modelCalls = [];
  const recordModelCall = call => modelCalls.push(call);
  let evidence = {
    buildId,
    ...(baseRevisionId && { baseRevisionId }),
    status: "generating",
    stage: "setup",
    maxRepairs,
    mastraVersion: mastraPackage.version,
    inputs: { spec: "spec.md" },
  };

  async function save(fields) {
    evidence = { ...evidence, ...fields, ...(modelCalls.length > 0 && { modelCalls: [...modelCalls] }) };
    await writeBuildRecord(buildDir, evidence);
    return evidence;
  }

  const acceptancePlanning = createStep({
    id: "plan-acceptance",
    inputSchema: phaseSchema,
    outputSchema: phaseSchema,
    async execute() {
      if (baseRevisionId !== undefined) {
        base = await resolveRevisionBase(stateDir, baseRevisionId);
        await save({ basePackageDigest: base.packageDigest, baseSourceDigest: base.sourceDigest });
      }
      const acceptedSpec = await readVerificationSpec(buildDir);
      if (acceptedSpec.clarification) {
        await save({ stage: "verification-planning", ...acceptedSpec.clarification });
        return done;
      }
      if (runnerPath === undefined) {
        await save({ stage: "verification-planning" });
        const planner = verificationPlanner ?? createMastraVerificationPlanner();
        if (planner.identity) await save({ verificationPlanner: planner.identity });
        const result = await deriveVerification({ buildDir, planner, base, acceptedSpec, recordModelCall });
        if (result.status !== "planned") {
          await save(result);
          return done;
        }
        await save({ checks: result.checks });
      }
      checkAttempt = createAttemptVerifier({ buildDir, runnerPath, checks: evidence.checks });
      return ready;
    },
  });

  const planning = createStep({
    id: "plan-package",
    inputSchema: phaseSchema,
    outputSchema: phaseSchema,
    async execute({ inputData }) {
      if (inputData.phase === "done") return inputData;
      workspace = await createBuilderWorkspace({ buildDir, base });
      await save({
        inputs: {
          spec: "spec.md",
          ...(base && { baseSpec: join("inputs", workspace.inputs.baseSpec) }),
          packageContract: "inputs/package-contract.md",
          skills: workspace.inputs.skills,
        },
        workspace: "workspace/source",
      });
      activeBuilder = builder ?? createMastraBuilder();
      const { provider, model, settings } = activeBuilder.identity;
      await save({ stage: "planning", model: { provider, model, ...(settings && { settings }) } });
      const planSchema = base ? revisionBuilderPlanSchema : builderPlanSchema;
      plan = planSchema.parse(await activeBuilder.plan({ workspace, recordModelCall }));
      if ("question" in plan) {
        await save({ status: "needs-clarification", question: plan.question });
        return done;
      }
      await writeFile(join(buildDir, "design.md"), `${plan.design}\n`, { mode: 0o600, flag: "wx" });
      await writeFile(join(buildDir, "tasks.md"), `${tasksMarkdown(plan.tasks)}\n`, { mode: 0o600, flag: "wx" });
      await save({
        design: "design.md",
        tasks: "tasks.md",
        ...(base && { interfaceChanges: plan.interfaceChanges, migration: plan.migration }),
      });
      return ready;
    },
  });

  const implementation = createStep({
    id: "implement-package",
    inputSchema: phaseSchema,
    outputSchema: phaseSchema,
    async execute({ inputData }) {
      if (inputData.phase === "done") return inputData;
      await save({ stage: "implementation" });
      try {
        await activeBuilder.implement({ workspace, ...plan, recordModelCall });
      } finally {
        await save({ sourceFiles: await workspace.listSource() });
      }
      if (evidence.sourceFiles.length === 0) throw new Error("The builder did not create any application source files.");
      return ready;
    },
  });

  const verification = createStep({
    id: "verify-package",
    inputSchema: phaseSchema,
    outputSchema: phaseSchema,
    async execute({ inputData }) {
      if (inputData.phase === "done") return inputData;

      const attempts = evidence.attempts ?? [];
      if (inputData.phase === "repair") {
        const failure = repairFailure(attempts);
        await save({ stage: "repair" });
        try {
          await activeBuilder.repair({ workspace, ...plan, failure, recordModelCall });
        } finally {
          await save({ sourceFiles: await workspace.listSource() });
        }
      }

      await save({ stage: "verification" });
      const { candidate, attempt, runtime, runner } = await checkAttempt({
        number: attempts.length + 1,
        sourceDir: workspace.sourceDir,
        basePackageDir: base?.packageDir,
        basePackageDigest: base?.packageDigest,
      });
      await save({ attempts: [...attempts, attempt], ...(runtime && { runtime }), ...(runner && { runner }) });
      if (candidate.status === "passed") {
        if (base && attempt.basePackageDigest !== base.packageDigest) {
          throw new Error("Update verification did not confirm the base package.");
        }
        evidence = await publishRevision({ stateDir, buildId, candidate, attempt: attempt.number, evidence });
        return done;
      }
      if (!attempt.infrastructure && attempt.number <= maxRepairs) return repair;

      await save(candidate);
      return done;
    },
  });

  const workflow = createWorkflow({
    id: "generate-app-package",
    inputSchema: phaseSchema,
    outputSchema: phaseSchema,
  }).then(acceptancePlanning).then(planning).then(implementation)
    .dowhile(verification, async ({ inputData }) => inputData.phase === "repair")
    .commit();
  const mastra = new Mastra({ workflows: { generate: workflow }, logger: false });

  await save({});
  try {
    const run = await mastra.getWorkflow("generate").createRun({ runId: buildId });
    const result = await run.start({ inputData: ready });
    if (result.status === "failed") throw result.error;
    if (result.status !== "success") throw new Error(`Generation workflow ended with status ${result.status}.`);
    return evidence;
  } catch (error) {
    return save({ status: "failed", message: error?.message ?? "The generation workflow failed." });
  }
}
