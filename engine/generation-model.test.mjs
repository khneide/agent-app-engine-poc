import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { inspectBuild } from "./build.mjs";
import { createBuilderWorkspace } from "./builder-workspace.mjs";
import { generatePackage } from "./generate.mjs";
import { createMastraBuilder } from "./mastra-builder.mjs";
import { createMastraVerificationPlanner } from "./mastra-verifier.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const specPath = fileURLToPath(new URL("../examples/workout-tracker/openspec/specs/workout-tracking/spec.md", import.meta.url));
const credential = "private-provider-credential-canary";

async function buildFixture(t, complete, {
  env = { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "scripted-provider", OPENAI_API_KEY: credential },
  endpoint = "http://127.0.0.1:11434/v1/chat/completions",
  authorization = "Bearer ollama",
} = {}) {
  const root = await mkdtemp(join(tmpdir(), "app-engine-model-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const protectedFile = join(root, "private.txt");
  await writeFile(protectedFile, credential);

  let calls = 0;
  let transportAssertion;
  const builder = createMastraBuilder({
    env,
    async fetch(url, options) {
      try {
        assert.equal(url, endpoint);
        assert.equal(new Headers(options.headers).get("authorization"), authorization);
        assert.equal(options.redirect, "error");
        assert.doesNotMatch(options.body, /private-provider-credential-canary/);
        calls += 1;
        return complete({ body: JSON.parse(options.body), calls, protectedFile });
      } catch (error) {
        transportAssertion = error;
        throw error;
      }
    },
  });

  const record = await generatePackage({
    stateDir, specPath, runnerPath: join(root, "runner-not-needed"), builder,
  });
  if (transportAssertion) throw transportAssertion;
  assert.ok(record.buildId);
  const { stdout, stderr } = await exec(process.execPath,
    [cli, "inspect", "--state-dir", stateDir, "--build", record.buildId], { cwd: root });
  assert.equal(stderr, "");
  assert.deepEqual(JSON.parse(stdout), record);
  const buildDir = join(stateDir, "builds", record.buildId);
  for (const entry of await readdir(buildDir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) {
      assert.doesNotMatch(await readFile(join(entry.parentPath, entry.name), "utf8"), /private-provider-credential-canary/);
    }
  }
  assert.equal(await readFile(protectedFile, "utf8"), credential);
  return { record, buildDir, calls };
}

function reply({ text = null, tool, args, finish = tool ? "tool_calls" : "stop",
  usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }) {
  return Response.json({
    id: "completion",
    object: "chat.completion",
    created: 1,
    model: "scripted-provider",
    choices: [{
      index: 0,
      finish_reason: finish,
      message: {
        role: "assistant",
        content: text,
        ...(tool && { tool_calls: [{ id: "tool-call", type: "function", function: { name: tool, arguments: JSON.stringify(args) } }] }),
      },
    }],
    usage,
  });
}

function verificationBrief(body) {
  const prompt = body.messages.at(-1).content;
  const diagnostic = prompt.split("\n\nVerification diagnostic\n")[1].split("\n\n")[0];
  return { prompt, diagnostic, brief: JSON.parse(diagnostic) };
}

test("the Mastra builder plans with read-only tools and an output limit still submits retained source to verification", async t => {
  const design = "Generate a PocketBase app with a standalone form.";
  const tasks = "- [ ] Create a migration and a web route.";
  const { record, buildDir, calls } = await buildFixture(t, ({ body, calls, protectedFile }) => {
    const tools = body.tools.map(tool => tool.function.name);
    if (calls === 1) {
      assert.deepEqual(tools, ["list_inputs", "read_input", "submit_plan", "request_clarification"]);
      assert.match(body.messages.at(-1).content, /Workout Tracking Specification/);
      assert.match(body.messages.at(-1).content, /package contract/i);
      return reply({ tool: "read_input", args: { path: protectedFile } });
    }
    if (calls === 2) {
      assert.deepEqual(tools, ["submit_plan", "request_clarification"]);
      assert.equal(body.tool_choice, "auto");
      assert.match(JSON.stringify(body.messages.at(-1)), /not a declared builder input/);
      return reply({ tool: "submit_plan", args: { design, tasks } });
    }
    assert.ok(tools.includes("write_source"));
    assert.ok(!tools.includes("submit_plan"));
    if (calls === 3) {
      assert.match(body.messages.at(-1).content, /Generate a PocketBase app/);
      return reply({ tool: "write_source", args: { path: "pb_hooks/example.pb.js", contents: "// generated\n" } });
    }
    assert.equal(calls, 4);
    assert.match(JSON.stringify(body.messages.at(-1)), /written/);
    return reply({ text: "I was about to hand off the candidate", finish: "length" });
  }, {
    env: {
      APP_ENGINE_PROVIDER: "ollama",
      APP_ENGINE_MODEL: "scripted-provider",
      APP_ENGINE_PLAN_MAX_STEPS: "2",
      APP_ENGINE_IMPLEMENT_MAX_STEPS: "3",
    },
  });
  assert.equal(calls, 4);
  assert.equal(record.status, "failed");
  assert.equal(record.stage, "verification");
  assert.equal(record.model.provider, "ollama");
  assert.equal(record.model.model, "scripted-provider");
  assert.equal(record.model.settings.maxOutputTokens, 12_000);
  assert.deepEqual(record.modelCalls.map(({ stage, attempt, outcome }) => [stage, attempt, outcome]), [
    ["design", undefined, "success"], ["design", undefined, "success"],
    ["implement", 1, "success"], ["implement", 1, "success"],
  ]);
  for (const call of record.modelCalls) {
    assert.equal(call.reasoningEffort, undefined);
    assert.deepEqual([call.inputTokens, call.outputTokens, call.cachedInputTokens], [10, 10, undefined]);
  }
  assert.ok(record.mastraVersion);
  assert.ok(record.inputs.skills.every(skill => skill.revision));
  assert.equal(await readFile(join(buildDir, record.design), "utf8"), `${design}\n`);
  assert.equal(await readFile(join(buildDir, record.tasks), "utf8"), `${tasks}\n`);
  assert.deepEqual(record.sourceFiles, ["pb_hooks/example.pb.js"]);
  assert.equal(await readFile(join(buildDir, record.workspace, record.sourceFiles[0]), "utf8"), "// generated\n");
  assert.equal(record.attempts.length, 1);
  assert.match(record.attempts[0].message, /Acceptance runner is unavailable/);
  assert.equal(await readFile(join(buildDir, record.attempts[0].source, record.sourceFiles[0]), "utf8"), "// generated\n");
  assert.ok(!record.revisionId);
});

test("the Mastra builder returns a clarification question with the accepted build ID", async t => {
  const question = "Should previously visible records be included in the weekly total after deletion?";
  const { record, calls } = await buildFixture(t, () => reply({ tool: "request_clarification", args: { question } }));
  assert.equal(calls, 1);
  assert.equal(record.status, "needs-clarification");
  assert.equal(record.stage, "planning");
  assert.equal(record.question, question);
  assert.ok(!record.revisionId);
  assert.ok(!record.design);
});

test("candidate submission on the last implementation step hands scoped source to verification", async t => {
  const source = "pb_hooks/example.pb.js";
  const obsolete = "pb_hooks/obsolete.pb.js";
  const contents = "// generated\n";
  const { record, buildDir, calls } = await buildFixture(t, ({ body, calls, protectedFile }) => {
    const tools = body.tools.map(tool => tool.function.name);
    if (calls === 1) {
      assert.ok(!tools.includes("submit_candidate"));
      assert.ok(!tools.includes("delete_source"));
      return reply({ tool: "submit_plan", args: { design: "Generate an app.", tasks: ["Create a hook."] } });
    }
    assert.ok(tools.includes("submit_candidate"));
    if (calls < 9) assert.ok(tools.includes("delete_source"));
    if (calls === 2) return reply({ tool: "submit_candidate", args: {} });
    if (calls === 3) {
      assert.match(JSON.stringify(body.messages.at(-1)), /Write application source before submitting a candidate/);
      return reply({ tool: "write_source", args: { path: protectedFile, contents } });
    }
    if (calls === 4) {
      assert.match(JSON.stringify(body.messages.at(-1)), /Use a relative file path/);
      return reply({ tool: "write_source", args: { path: "pb_hooks/000-engine-local.pb.js", contents } });
    }
    if (calls === 5) {
      assert.match(JSON.stringify(body.messages.at(-1)), /The engine provides pb_hooks\/000-engine-local.pb.js/);
      return reply({ tool: "delete_source", args: { path: protectedFile } });
    }
    if (calls === 6) {
      assert.match(JSON.stringify(body.messages.at(-1)), /Use a relative file path/);
      return reply({ tool: "write_source", args: { path: obsolete, contents } });
    }
    if (calls === 7) return reply({ tool: "delete_source", args: { path: obsolete } });
    if (calls === 8) {
      assert.match(JSON.stringify(body.messages.at(-1)), /deleted/);
      return reply({ tool: "write_source", args: { path: source, contents } });
    }
    assert.equal(calls, 9);
    assert.deepEqual(tools, ["submit_candidate"]);
    assert.equal(body.tool_choice, "auto");
    return reply({ tool: "submit_candidate", args: {} });
  }, { env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "scripted-provider", APP_ENGINE_IMPLEMENT_MAX_STEPS: "8" } });
  assert.equal(calls, 9);
  assert.equal(record.stage, "verification");
  assert.equal(record.attempts.length, 1);
  assert.match(record.attempts[0].message, /Acceptance runner is unavailable/);
  assert.equal(await readFile(join(buildDir, record.attempts[0].source, source), "utf8"), contents);
  await assert.rejects(readFile(join(buildDir, record.attempts[0].source, obsolete)), { code: "ENOENT" });
});

test("uncalled oMLX handoff at the tool step cap still verifies completed source", async t => {
  const source = "pb_hooks/example.pb.js";
  const contents = "// generated\n";
  const { record, buildDir, calls } = await buildFixture(t, ({ body, calls }) => {
    if (calls === 1) {
      return reply({ tool: "submit_plan", args: { design: "Generate an app.", tasks: ["Create a hook."] } });
    }
    if (calls === 2) return reply({ tool: "write_source", args: { path: source, contents } });
    assert.equal(calls, 3);
    assert.deepEqual(body.tools.map(tool => tool.function.name), ["submit_candidate"]);
    assert.deepEqual(body.tool_choice, { type: "function", function: { name: "submit_candidate" } });
    return reply({ tool: "submit_candidate", args: { invalid: true } });
  }, {
    env: {
      APP_ENGINE_PROVIDER: "omlx", APP_ENGINE_MODEL: "qwen3.8",
      OMLX_API_KEY: credential, APP_ENGINE_IMPLEMENT_MAX_STEPS: "2",
    },
    endpoint: "http://127.0.0.1:8000/v1/chat/completions",
    authorization: `Bearer ${credential}`,
  });
  assert.equal(calls, 3);
  assert.equal(record.stage, "verification");
  assert.equal(record.attempts.length, 1);
  assert.match(record.attempts[0].message, /Acceptance runner is unavailable/);
  assert.equal(await readFile(join(buildDir, record.attempts[0].source, source), "utf8"), contents);
  assert.ok(!record.revisionId);
});

test("an empty tool stage at the step cap cannot reach verification", async t => {
  const { record, calls } = await buildFixture(t, ({ calls }) => calls === 1
    ? reply({ tool: "submit_plan", args: { design: "Generate an app.", tasks: ["Create a hook."] } })
    : reply({ tool: "submit_candidate", args: {} }), {
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "scripted-provider", APP_ENGINE_IMPLEMENT_MAX_STEPS: "1" },
  });
  assert.equal(calls, 2);
  assert.equal(record.status, "failed");
  assert.equal(record.stage, "implementation");
  assert.match(record.message, /ended before completing the stage/);
  assert.equal(record.attempts, undefined);
});

test("an output limit leaves an actionable diagnostic when planning or empty-source coding is interrupted", async t => {
  for (const stage of ["planning", "implementation"]) {
    await t.test(stage, async t => {
      const stopAtImplementation = stage === "implementation";
      const { record, calls } = await buildFixture(t, ({ calls }) => calls === 1 && stopAtImplementation
        ? reply({ tool: "submit_plan", args: { design: "Generate an app.", tasks: ["Create a hook."] } })
        : reply({ text: "Partial response", finish: "length" }));
      assert.equal(calls, stopAtImplementation ? 2 : 1);
      assert.equal(record.status, "failed");
      assert.equal(record.stage, stage);
      assert.match(record.message, /model output limit.*APP_ENGINE_MODEL_MAX_OUTPUT_TOKENS/);
      assert.equal(record.attempts, undefined);
      assert.ok(!record.revisionId);
    });
  }
});

test("repair changes a short snippet and the final step accepts text completion", async t => {
  const buildDir = await mkdtemp(join(tmpdir(), "app-engine-model-repair-"));
  t.after(() => rm(buildDir, { recursive: true, force: true }));
  await writeFile(join(buildDir, "spec.md"), "An app specification\n");
  const workspace = await createBuilderWorkspace({ buildDir });
  const source = "pb_hooks/example.pb.js";
  const oldText = "return e.html(page);";
  const newText = "return e.html(200, page);";
  const prelude = "// Unchanged helper code.\n".repeat(1000);
  await workspace.writeSource(source, prelude + oldText + "\n");
  let calls = 0;
  const builder = createMastraBuilder({
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "scripted-provider", APP_ENGINE_REPAIR_MAX_STEPS: "2" },
    async fetch(_url, options) {
      const body = JSON.parse(options.body);
      const tools = body.tools.map(tool => tool.function.name);
      calls += 1;
      if (calls === 1) {
        assert.ok(tools.includes("read_input"));
        assert.ok(tools.includes("read_source"));
        assert.ok(tools.includes("write_source"));
        assert.ok(tools.includes("replace_source"));
        assert.match(body.messages.at(-1).content, /last repair submitted identical source/);
        assert.match(body.messages.at(-1).content, /last repair left the same verification failure/);
        assert.match(body.messages.at(-1).content, /Make a targeted source edit before handing the candidate back/);
        assert.match(body.messages.at(-1).content, /replace_source for targeted changes/);
        const { brief, diagnostic } = verificationBrief(body);
        assert.equal(brief.message, "Repair the hook.");
        assert.deepEqual(brief.previousAttempt, { number: 1, sameSource: true, sameDiagnostic: true });
        assert.equal(brief.verification.exitCode, null);
        assert.equal(brief.verification.signal, "SIGTERM");
        assert.match(brief.verification.stderr, /^FAIL GET \/ — expected 200, observed 400/);
        assert.match(brief.verification.stderr, /launcher exited on SIGTERM$/);
        assert.match(brief.verification.stdout, /^PASS health check/);
        assert.match(brief.verification.stdout, /rendered 0 rows$/);
        assert.ok(Buffer.byteLength(diagnostic) < 2500);
        assert.doesNotMatch(diagnostic, /OMITTED SCRIPT LOG/);
        return reply({ tool: "replace_source", args: { path: source, oldText, newText } });
      }
      assert.deepEqual(tools, ["submit_candidate"]);
      assert.equal(body.tool_choice, "auto");
      assert.match(JSON.stringify(body.messages.at(-1)), /replaced/);
      return reply({ text: "The repair is complete." });
    },
  });
  await builder.repair({
    workspace,
    design: "Create an app.",
    tasks: "Implement the hook.",
    failure: {
      attempt: 2,
      message: "Repair the hook.",
      verification: {
        exitCode: null, signal: "SIGTERM",
        stderr: "FAIL GET / — expected 200, observed 400\n" + "🌈".repeat(1500)
          + "OMITTED SCRIPT LOG" + "x".repeat(2000) + "\nlauncher exited on SIGTERM",
        stdout: "PASS health check\n" + "😎".repeat(1500) + "\nrendered 0 rows",
      },
      previousAttempt: { number: 1, sameSource: true, sameDiagnostic: true },
    },
  });
  assert.equal(calls, 2);
  assert.equal(await workspace.readSource(source), prelude + newText + "\n");
});

test("the Mastra repair request bounds and groups derived evidence while keeping distinct failures", async t => {
  const buildDir = await mkdtemp(join(tmpdir(), "app-engine-model-repair-"));
  t.after(() => rm(buildDir, { recursive: true, force: true }));
  await writeFile(join(buildDir, "spec.md"), "An accepted app specification\n");
  const workspace = await createBuilderWorkspace({ buildDir });
  await workspace.writeSource("pb_hooks/example.pb.js", "// generated");

  const receipt = { status: "passed", phase: "candidate", action: "call", target: "addSwatch", replayVerified: true,
    observed: "PASSED PAYLOAD".repeat(3000) };
  const baseCall = { status: "passed", phase: "base", action: "call", target: "seedSwatch" };
  const open = { status: "failed", phase: "candidate", action: "open", target: "/",
    expected: "successful app navigation to /", observed: "HTTP 400" };
  const opened = { status: "passed", phase: "candidate", action: "open", target: "/" };
  const filled = ["Ink name", "Color family"].map(target => ({ status: "passed", phase: "candidate", action: "fill", target }));
  const click = { status: "failed", phase: "candidate", action: "click", target: "Add Swatch", expected: "successful click" };
  const outcome = { status: "failed", phase: "candidate", action: "assert-result", target: [1, "name"],
    comparison: "equals", expected: "Blue Ink", observed: { missing: true }, source: {
      operation: "listSwatches", callStep: 3, container: { path: [], arrayLength: 1, preview: "[{ name: 'Black Ink' }]" },
    } };
  const failedCheck = (scenarioId, step, message, prior = []) => ({
    status: "failed", phase: prior.includes(baseCall) ? "transition" : "candidate", scenarioId, scenario: scenarioId,
    failedPhase: step.phase, steps: [...prior, step], message,
  });
  const openMessage = 'Expected "successful app navigation to /", observed "HTTP 400".';
  const clickTimeout = port => `locator.click: Timeout 5000ms exceeded.\nCall log:\n`
    + `waiting for getByRole('button', { name: 'Add Swatch', exact: true }) at http://127.0.0.1:${port}`;
  const failedClick = (scenarioId, scenario, port, prior, target = click.target) => {
    const observed = clickTimeout(port);
    return { ...failedCheck(scenarioId, { ...click, target, observed }, observed, prior), scenario };
  };
  const formScenarios = [
    failedClick("S9", "Adding from the form shows the row in the ink color", 50001, [opened, ...filled]),
    {
      ...failedCheck("S10", { ...click, observed: `\x1b[2m${clickTimeout(50002)}\x1b[22m\n` }, clickTimeout(50002),
        [receipt, opened, ...filled]),
      scenario: "Submitting the form twice with the same name creates two records",
    },
    failedClick("S11", "An empty form submission is rejected", 50003, [opened]),
  ];
  const additionalClickFailures = Array.from({ length: 25 }, (_, index) =>
    failedClick(`S${index + 14}`, "A long scenario name ".repeat(100), 50001, [opened, ...filled]));
  const scenarios = [
    { status: "passed", scenarioId: "S1", steps: [receipt] },
    failedCheck("S2", open, openMessage, [receipt]),
    failedCheck("B3", open, openMessage, [baseCall, receipt]),
    failedCheck("S4", { ...open, phase: "base" }, openMessage),
    ...formScenarios,
    ...additionalClickFailures,
    failedClick("S7", "A different control is unavailable", 50001, [opened], "Save Swatch"),
    failedCheck("S8", outcome, 'Expected "Blue Ink", observed {"missing":true}.', [receipt, receipt, {
      status: "passed", phase: "candidate", action: "call", target: "listSwatches",
    }]),
    { status: "failed", scenarioId: "S12", failedPhase: "base", steps: [],
      message: "launcher expected /healthz\n" + "worker output ".repeat(3000) + "\nPocketBase migration failed" },
    failedCheck("S13", { ...open, observed: "HTTP 500" }, "A different navigation failure."),
  ];
  const failure = { attempt: 1, verification: {
    scenarios, exitCode: 1, signal: null, stdout: "PASS transcript", stderr: "FAIL transcript",
  } };
  const original = structuredClone(failure);
  const diagnostics = [];
  const builder = createMastraBuilder({
    env: { APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "scripted-provider" },
    async fetch(_url, options) {
      const body = JSON.parse(options.body);
      const { prompt, diagnostic, brief } = verificationBrief(body);
      diagnostics.push(diagnostic);
      assert.match(prompt, /An accepted app specification/);
      assert.doesNotMatch(diagnostic, /PASSED PAYLOAD|FAIL transcript|PASS transcript|renderSwatchPage/);
      assert.ok(Buffer.byteLength(diagnostic) < 4200);
      assert.ok(Buffer.byteLength(diagnostic) < Buffer.byteLength(JSON.stringify(failure)) / 10);
      const { scenarioCount, failedScenarioCount, failureGroupCount, failures } = brief.verification;
      assert.deepEqual([scenarioCount, failedScenarioCount, failureGroupCount, failures.length], [36, 35, 7, 6]);
      const [navigation, failedBase, missingButton, differentTarget, mcp, startup] = failures;
      assert.equal(navigation.phase, "candidate");
      assert.deepEqual(navigation.scenarioIds, ["S2", "B3"]);
      assert.equal(navigation.count, 2);
      assert.equal(navigation.action, "open");
      assert.equal(navigation.target, "/");
      assert.equal(navigation.observed, "HTTP 400");
      assert.deepEqual(navigation.setup.writeReplays, {
        count: 1, last: { scenarioId: "S2", phase: "candidate", action: "call", target: "addSwatch", replayVerified: true },
      });
      assert.deepEqual(navigation.setup.baseCall, { scenarioId: "B3", phase: "base", action: "call", target: "seedSwatch" });
      assert.equal(failedBase.phase, "base");
      assert.deepEqual(failedBase.scenarioIds, ["S4"]);
      assert.equal(missingButton.target, "Add Swatch");
      assert.match(missingButton.observed, /Timeout 5000ms exceeded[\s\S]*getByRole\('button'/);
      assert.equal(missingButton.count, 28);
      assert.equal(missingButton.scenarioIds.length, 24);
      assert.deepEqual(missingButton.scenarioIds.slice(0, 3), ["S9", "S10", "S11"]);
      assert.deepEqual(missingButton.scenarioSamples.slice(0, 3), [
        { id: "S9", name: "Adding from the form shows the row in the ink color",
          completedFieldFills: { count: 2, labels: ["Ink name", "Color family"] } },
        { id: "S10", name: "Submitting the form twice with the same name creates two records",
          completedFieldFills: { count: 2, labels: ["Ink name", "Color family"] } },
        { id: "S11", name: "An empty form submission is rejected", completedFieldFills: { count: 0, labels: [] } },
      ]);
      assert.ok(Buffer.byteLength(JSON.stringify(missingButton.scenarioSamples)) <= 768);
      assert.deepEqual(missingButton.setup.writeReplays, {
        count: 1, last: { scenarioId: "S10", phase: "candidate", action: "call", target: "addSwatch", replayVerified: true },
      });
      assert.equal(differentTarget.target, "Save Swatch");
      assert.deepEqual(mcp.target, [1, "name"]);
      assert.equal(mcp.expected, "Blue Ink");
      assert.deepEqual(mcp.observed, { missing: true });
      assert.deepEqual(mcp.source, outcome.source);
      assert.deepEqual(mcp.setup.writeReplays, {
        count: 2, last: { scenarioId: "S8", phase: "candidate", action: "call", target: "addSwatch", replayVerified: true },
      });
      assert.equal(startup.phase, "base");
      assert.match(startup.message, /^launcher expected \/healthz[\s\S]*PocketBase migration failed$/);
      return reply({ tool: "submit_candidate", args: {} });
    },
  });
  const input = { workspace, design: "Create an app.", tasks: "Implement the hook.", failure };
  await builder.repair(input);
  await builder.repair(input);
  assert.equal(diagnostics.length, 2);
  assert.equal(diagnostics[0], diagnostics[1]);
  assert.deepEqual(failure, original);
});

test("an invalid planning response retains an actionable planning diagnostic", async t => {
  const { record, calls } = await buildFixture(t, ({ calls }) => calls === 1
    ? reply({ tool: "submit_plan", args: { design: "A design with no tasks", tasks: [] } })
    : reply({ text: "I will plan the app." }));
  assert.equal(calls, 2);
  assert.equal(record.status, "failed");
  assert.equal(record.stage, "planning");
  assert.match(record.message, /did not return a valid design and task list or a clarification question/);
  assert.ok(!record.revisionId);
});

test("a provider error retains an actionable stage diagnostic without persisting the error body", async t => {
  const { record, calls } = await buildFixture(t, () => Response.json({
    error: { message: `Credential rejected: ${credential}`, type: "invalid_request_error" },
  }, { status: 401 }));
  assert.equal(calls, 1);
  assert.equal(record.status, "failed");
  assert.equal(record.stage, "planning");
  assert.match(record.message, /HTTP 401.*Check the model provider credentials and access/);
  assert.ok(!record.revisionId);
  const [{ elapsedMs, ...call }] = record.modelCalls;
  assert.ok(elapsedMs >= 0);
  assert.deepEqual(call, {
    stage: "design", provider: "ollama", model: "scripted-provider",
    httpStatus: 401, outcome: "error", errorKind: "provider",
  });
});

test("verification model request failures do not use the planning correction", async t => {
  for (const failure of [
    {
      name: "HTTP rejection", httpStatus: 401, code: "verification-provider-request", message: /HTTP 401.*credentials/,
      fetch: () => Response.json({ error: { message: credential } }, { status: 401 }),
    },
    {
      name: "transport", code: "verification-provider-request", message: /did not complete the model request/,
      fetch() { throw new TypeError(credential); },
    },
    {
      name: "deadline", code: "verification-planner-deadline", message: /model request exceeded its deadline/,
      fetch: options => delay(2000, reply({ text: credential }), { signal: options.signal }),
    },
  ]) {
    await t.test(failure.name, async t => {
      const stateDir = await mkdtemp(join(tmpdir(), "app-engine-planner-request-"));
      t.after(() => rm(stateDir, { recursive: true, force: true }));
      let calls = 0;
      const verificationPlanner = createMastraVerificationPlanner({
        env: {
          APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "planner-fixture", APP_ENGINE_MODEL_STEP_TIMEOUT_MS: "200",
        },
        fetch(_url, options) {
          calls += 1;
          return failure.fetch(options);
        },
      });
      const build = await generatePackage({
        stateDir, specPath, verificationPlanner,
        builder: { get identity() { assert.fail("The builder should not start"); } },
      });
      assert.equal(calls, 1);
      assert.equal(build.status, "failed");
      assert.equal(build.stage, "verification-planning");
      assert.equal(build.diagnostics.length, 1);
      const [diagnostic] = build.diagnostics;
      assert.equal(diagnostic.stage, "verification-planning");
      assert.equal(diagnostic.code, failure.code);
      assert.match(diagnostic.message, failure.message);
      assert.equal(build.message, diagnostic.message);
      assert.equal(build.revisionId, undefined);
      assert.equal(build.modelCalls.length, 1);
      const [modelCall] = build.modelCalls;
      assert.equal(modelCall.httpStatus, failure.httpStatus);
      assert.equal(modelCall.outcome, "error");
      assert.equal(modelCall.errorKind, failure.name === "deadline" ? "deadline" : "provider");
      const retained = await inspectBuild({ stateDir, buildId: build.buildId });
      assert.deepEqual(retained, build);
      assert.ok(!JSON.stringify(retained).includes(credential));
      const buildDir = join(stateDir, "builds", build.buildId);
      for (const path of ["checks.json", "verification-planning", "workspace"]) {
        await assert.rejects(access(join(buildDir, path)), { code: "ENOENT" });
      }
    });
  }
});

test("concurrent builds retain their own planning, correction, design, implementation and repair costs", async t => {
  const root = await mkdtemp(join(tmpdir(), "app-engine-stage-costs-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, "state");
  const ready = "Ready for inspection";
  const pending = "Under review";
  async function prepareSpec(name, label) {
    const path = join(root, name + ".md");
    await writeFile(path, `# Status Board Specification

## Purpose

Display the current status on a standalone page so a visitor can read it.

## Requirements

### Requirement: Display status
The browser SHALL display the current status.

#### Scenario: Open the status board
- **WHEN** the visitor opens the browser page
- **THEN** the page shows "${label}"
`);
    return path;
  }
  const specPaths = await Promise.all([prepareSpec("complete", ready), prepareSpec("deadline", pending)]);
  const { promise: startedBoth, resolve: bothStarted } = Promise.withResolvers();
  let initialPlans = 0;
  const settings = {
    APP_ENGINE_PROVIDER: "ollama", APP_ENGINE_MODEL: "builder-fixture",
    APP_ENGINE_MODEL_REASONING_EFFORT: "high", APP_ENGINE_REPAIR_REASONING_EFFORT: "medium",
  };
  const verificationPlanner = createMastraVerificationPlanner({
    env: { ...settings, APP_ENGINE_MODEL: "planner-fixture", APP_ENGINE_MODEL_STEP_TIMEOUT_MS: "2000" },
    async fetch(_url, options) {
      const body = JSON.parse(options.body);
      const input = JSON.parse(body.messages.at(-1).content);
      const completes = input.spec?.includes(ready) || JSON.stringify(input).includes(ready);
      assert.equal(body.reasoning_effort, "high");
      if (!input.correction) {
        if (++initialPlans === 2) bothStarted();
        await startedBoth;
        return reply({ text: completes ? `{ invalid JSON ${credential}` : JSON.stringify({ status: "planned", checks: [] }),
          usage: { prompt_tokens: completes ? 50 : 60, completion_tokens: 7 } });
      }
      if (!completes) {
        assert.equal(input.correction.mode, "scoped");
        // A transport can ignore cancellation. Keep it pending past Mastra's deadline.
        await delay(2400);
        return reply({ text: "Too late to correct" });
      }
      assert.equal(input.correction.mode, "replacement");
      assert.equal(input.correction.previousDraft, null);
      assert.equal(input.correction.diagnostics[0].code, "verification-response-invalid-json");
      assert.ok(!JSON.stringify(body).includes(credential));
      const steps = [{ action: "open", path: "/" }, { action: "assert-visible", text: ready }];
      return reply({
        text: JSON.stringify({ status: "planned", checks: [{ scenario: "S1", steps }] }),
        usage: {
          prompt_tokens: 75, completion_tokens: 15,
          prompt_tokens_details: { cached_tokens: 40 }, completion_tokens_details: { reasoning_tokens: 0 },
        },
      });
    },
  });
  const source = "pb_hooks/status.pb.js";
  const before = "Before repair";
  const outputs = [
    reply({ tool: "submit_plan", args: { design: "Serve a simple page.", tasks: "Write the routes." } }),
    reply({ tool: "write_source", args: { path: source, contents:
      `routerAdd("GET", "/healthz", e => e.json(200, {status:"ok"}));
routerAdd("GET", "/{$}", e => e.html(200, "<p>${before}</p>"));\n` } }),
    reply({ tool: "write_source", args: { path: "pb_hooks/app-surfaces.json", contents: '{"browser":{"path":"/"}}' } }),
    reply({ tool: "submit_candidate", args: {} }),
    reply({ tool: "replace_source", args: { path: source, oldText: before, newText: ready } }),
    reply({ tool: "submit_candidate", args: {} }),
  ];
  const efforts = [];
  const builder = createMastraBuilder({
    env: settings,
    fetch(_url, options) {
      const { reasoning_effort } = JSON.parse(options.body);
      efforts.push(reasoning_effort);
      return outputs.shift();
    },
  });
  const [passed, failed] = await Promise.all(specPaths.map(specPath =>
    generatePackage({ stateDir, specPath, builder, verificationPlanner, maxRepairs: 1 })));
  assert.deepEqual(efforts, ["high", "high", "high", "high", "medium", "medium"]);
  assert.equal(passed.status, "passed", passed.message ?? passed.verification?.stderr);
  assert.deepEqual(passed.attempts.map(({ status }) => status), ["failed", "passed"]);
  assert.deepEqual(passed.modelCalls.map(({ stage, attempt, reasoningEffort, inputTokens }) =>
    [stage, attempt, reasoningEffort, inputTokens]), [
    ["verification-planning", 1, "high", 50],
    ["verification-correction", 2, "high", 75],
    ["design", undefined, "high", 10],
    ["implement", 1, "high", 10], ["implement", 1, "high", 10], ["implement", 1, "high", 10],
    ["repair", 2, "medium", 10], ["repair", 2, "medium", 10],
  ]);
  const { outputTokens, cachedInputTokens, reasoningOutputTokens } = passed.modelCalls[1];
  assert.deepEqual([outputTokens, cachedInputTokens, reasoningOutputTokens], [15, 40, 0]);
  assert.ok(passed.modelCalls.every(call => call.elapsedMs >= 0 && call.outcome === "success"));
  assert.equal(passed.modelCalls[0].httpStatus, 200);
  const planningDir = join(stateDir, "builds", passed.buildId, "verification-planning");
  const rejected = JSON.parse(await readFile(join(planningDir, "rejected-1.json"), "utf8"));
  assert.equal(rejected.previousDraft, null);
  assert.equal(rejected.diagnostics[0].stage, "verification-planning");
  assert.equal(rejected.diagnostics[0].code, "verification-response-invalid-json");
  assert.equal(JSON.parse(await readFile(join(planningDir, "correction-2.json"), "utf8")).response.status, "planned");
  for (const file of await readdir(planningDir)) {
    assert.ok(!(await readFile(join(planningDir, file), "utf8")).includes(credential));
  }

  assert.equal(failed.status, "failed");
  assert.equal(failed.stage, "verification-planning");
  assert.equal(failed.diagnostics[0].code, "verification-planner-deadline");
  assert.equal(failed.diagnostics[0].stage, "verification-correction");
  assert.equal(failed.modelCalls[0].inputTokens, 60);
  assert.equal(failed.modelCalls.length, 2);
  const { elapsedMs, ...correction } = failed.modelCalls[1];
  assert.ok(elapsedMs >= 1900);
  assert.deepEqual(correction, {
    stage: "verification-correction", attempt: 2, provider: "ollama", model: "planner-fixture",
    reasoningEffort: "high", outcome: "error", errorKind: "deadline",
  });
  for (const build of [passed, failed]) {
    const record = await inspectBuild({ stateDir, buildId: build.buildId });
    assert.deepEqual(record.modelCalls, build.modelCalls);
  }
});

test("oMLX receives its own credential and Qwen tuning while inspection records safe settings only", async t => {
  const question = "Is the week selected by default based on the user’s timezone?";
  const extra = { top_k: 30, min_p: 0.05, enable_thinking: true, thinking_budget: 512 };
  const { record, calls } = await buildFixture(t, ({ body }) => {
    assert.equal(body.model, "qwen3.8");
    assert.equal(body.reasoning_effort, "high");
    assert.equal(body.max_tokens, 9876);
    assert.equal(body.temperature, 0);
    assert.equal(body.top_p, 0.75);
    for (const [key, value] of Object.entries(extra)) assert.equal(body[key], value);
    return reply({ text: JSON.stringify({ question }) });
  }, {
    env: {
      APP_ENGINE_PROVIDER: "omlx",
      APP_ENGINE_MODEL: "qwen3.8",
      APP_ENGINE_MODEL_BASE_URL: "http://localhost:8011/v1/",
      OMLX_API_KEY: credential,
      OPENAI_API_KEY: "do-not-use-openai-key-for-omlx",
      APP_ENGINE_MODEL_REASONING_EFFORT: "high",
      APP_ENGINE_MODEL_TEMPERATURE: "0",
      APP_ENGINE_MODEL_TOP_P: "0.75",
      APP_ENGINE_MODEL_MAX_OUTPUT_TOKENS: "9876",
      APP_ENGINE_MODEL_MAX_RETRIES: "1",
      APP_ENGINE_MODEL_STEP_TIMEOUT_MS: "220000",
      APP_ENGINE_PLAN_MAX_STEPS: "2",
      APP_ENGINE_PLAN_TIMEOUT_MS: "120000",
      APP_ENGINE_MODEL_EXTRA_BODY: JSON.stringify(extra),
    },
    endpoint: "http://localhost:8011/v1/chat/completions",
    authorization: `Bearer ${credential}`,
  });
  assert.equal(calls, 1);
  assert.equal(record.status, "needs-clarification");
  assert.equal(record.question, question);
  assert.equal(record.model.provider, "omlx");
  const settings = record.model.settings;
  assert.deepEqual(settings.stages.plan, { maxSteps: 2, totalMs: 120_000 });
  assert.equal(settings.reasoningEffort, "high");
  assert.equal(settings.temperature, 0);
  assert.equal(settings.topP, 0.75);
  assert.equal(settings.maxOutputTokens, 9876);
  assert.equal(settings.maxRetries, 1);
  assert.equal(settings.stepMs, 220_000);
  assert.match(settings.extraBodyDigest, /^sha256:[a-f0-9]{64}$/);
  for (const key of Object.keys(extra)) assert.equal(settings[key], undefined);
});

test("switching to OpenAI uses Responses and its native effort field", async t => {
  const question = "Should weeks follow the user's local calendar?";
  const { record, calls } = await buildFixture(t, ({ body }) => {
    assert.equal(body.model, "gpt-5.4");
    assert.equal(body.reasoning.effort, "high");
    assert.equal(body.max_output_tokens, 4567);
    assert.equal(body.parallel_tool_calls, false);
    assert.equal(body.reasoning_effort, undefined);
    return Response.json({
      id: "resp_test", model: "gpt-5.4", created_at: 1, status: "completed",
      output: [{
        type: "message", role: "assistant", id: "msg_test",
        content: [{ type: "output_text", text: JSON.stringify({ question }), annotations: [] }],
      }],
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
    });
  }, {
    env: {
      APP_ENGINE_PROVIDER: "openai",
      APP_ENGINE_MODEL: "gpt-5.4",
      APP_ENGINE_MODEL_BASE_URL: "http://127.0.0.1:8000/v1",
      OPENAI_API_KEY: credential,
      OMLX_API_KEY: "do-not-use-omlx-key-for-openai",
      APP_ENGINE_MODEL_REASONING_EFFORT: "high",
      APP_ENGINE_MODEL_MAX_OUTPUT_TOKENS: "4567",
      APP_ENGINE_MODEL_EXTRA_BODY: '{"parallel_tool_calls":false}',
    },
    endpoint: "https://api.openai.com/v1/responses",
    authorization: `Bearer ${credential}`,
  });
  assert.equal(calls, 1);
  assert.equal(record.status, "needs-clarification", record.message);
  assert.equal(record.question, question);
});

test("OpenAI repair uses the repair effort in the native Responses field", async t => {
  const buildDir = await mkdtemp(join(tmpdir(), "app-engine-openai-repair-"));
  t.after(() => rm(buildDir, { recursive: true, force: true }));
  await writeFile(join(buildDir, "spec.md"), "An app specification\n");
  const workspace = await createBuilderWorkspace({ buildDir });
  const observations = [];
  const builder = createMastraBuilder({
    env: {
      APP_ENGINE_PROVIDER: "openai", APP_ENGINE_MODEL: "gpt-5.4", OPENAI_API_KEY: credential,
      APP_ENGINE_MODEL_REASONING_EFFORT: "high", APP_ENGINE_REPAIR_REASONING_EFFORT: "medium",
    },
    fetch(_url, options) {
      const body = JSON.parse(options.body);
      assert.equal(body.reasoning.effort, "medium");
      assert.equal(body.reasoning_effort, undefined);
      return Response.json({
        id: "resp_repair", model: "gpt-5.4", created_at: 1, status: "completed",
        output: [{
          type: "message", role: "assistant", id: "msg_repair",
          content: [{ type: "output_text", text: "Repair complete.", annotations: [] }],
        }],
        usage: {
          input_tokens: 40, output_tokens: 2, total_tokens: 42,
          input_tokens_details: { cached_tokens: 0 },
        },
      });
    },
  });
  await builder.repair({
    workspace, design: "Create an app.", tasks: "Implement the hook.",
    failure: { attempt: 2, message: "The package did not start." },
    recordModelCall: call => observations.push(call),
  });
  assert.equal(observations.length, 1);
  const [{ elapsedMs, ...call }] = observations;
  assert.ok(elapsedMs >= 0);
  assert.deepEqual(call, {
    stage: "repair", attempt: 3, provider: "openai", model: "gpt-5.4",
    reasoningEffort: "medium", httpStatus: 200, outcome: "success",
    inputTokens: 40, outputTokens: 2, cachedInputTokens: 0,
  });
});

test("model configuration rejects credential, authority, and request overrides before calling the provider", () => {
  const local = { APP_ENGINE_PROVIDER: "omlx", APP_ENGINE_MODEL: "qwen3.8", OMLX_API_KEY: credential };
  for (const [overrides, diagnostic] of [
    [{ OMLX_API_KEY: "", OPENAI_API_KEY: credential }, /Set OMLX_API_KEY/],
    [{ APP_ENGINE_MODEL_BASE_URL: "https://api.openai.com/v1" }, /local OpenAI-compatible/],
    [{ APP_ENGINE_MODEL_BASE_URL: `http://${credential}@127.0.0.1:8000/v1` }, /local OpenAI-compatible/],
    [{ APP_ENGINE_MODEL_REASONING_EFFORT: "unbounded" }, /supported effort level/],
    [{ APP_ENGINE_REPAIR_REASONING_EFFORT: "unbounded" }, /APP_ENGINE_REPAIR_REASONING_EFFORT.*supported effort level/],
    [{ APP_ENGINE_MODEL_TOP_P: "1.1" }, /TOP_P/],
    [{ APP_ENGINE_REPAIR_MAX_STEPS: "0" }, /REPAIR_MAX_STEPS/],
    [{ APP_ENGINE_MODEL_EXTRA_BODY: "[1]" }, /JSON object/],
    [{ APP_ENGINE_MODEL_EXTRA_BODY: '{"tools":[]}' }, /cannot override/],
    [{ APP_ENGINE_MODEL_EXTRA_BODY: '{"authorization":"config-secret"}' }, /cannot override/],
    [{ APP_ENGINE_MODEL_EXTRA_BODY: '{"max_completion_tokens":1}' }, /cannot override/],
  ]) {
    assert.throws(() => createMastraBuilder({ env: { ...local, ...overrides } }), error => {
      assert.match(error.message, diagnostic);
      assert.doesNotMatch(error.message, /private-provider-credential-canary|config-secret/);
      return true;
    });
  }
});
