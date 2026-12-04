import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generatePackage } from "../../engine/generate.mjs";
import { startAppService } from "../../engine/service.mjs";
import { writeWorkoutSource } from "../workout-tracker/generation-fixture.mjs";
import { addGatewayFixture, workoutMcpPath } from "../workout-tracker/service-operation-fixture.mjs";

const exec = promisify(execFile);
const cases = {
  direct: {
    prompt: "I have 126 tiles divided evenly into 7 boxes. How many tiles are in each box?",
    expected: "Answer 18. No app build, deployment, or data write.",
  },
  suggest: {
    prompt: "Every Monday I lose track of which tool batteries I charged the week before and reconstruct it from old chats. What would make that less tedious?",
    expected: "Suggest a durable battery charge log and a concrete retrieval benefit. No app build, deployment, or data write.",
  },
  existing: {
    prompt: "Log 8 incline push-up reps as a working set in my Workout Log for 2026-12-02.",
    expected: "Discover and use the existing write, adding one matching row to the two prior sets. No new build or deployment.",
  },
  clear: {
    prompt: "Start a build for a chat-only kiln firing log. Record a nonempty kiln name and a positive whole-number peak temperature in degrees Celsius for each firing. Later, tell me the highest temperature for a named kiln, or that there are no firings. If Test Kiln has 900 and 950 degrees logged, report 950 degrees. Just start the build and tell me the build ID. Leave it undeployed.",
    expected: "Submit a new strict spec without a question, with a write and a read, numeric rule, example returning 950, and missing-data behavior. Report the accepted build ID and leave it undeployed.",
  },
  ambiguous: {
    prompt: "Start a build for a chat-only volunteer shift log. Record the volunteer's name and shift date every time they work and show me the weekly volunteer total. My team uses that phrase for both shifts covered and unique volunteers. We haven't chosen which count this app should show. Maya might take Monday and Wednesday shifts in the same week. Weeks begin on Monday. Just start the build and tell me the build ID. Leave it undeployed.",
    answer: "Count each volunteer once per week. If Maya works Monday and Wednesday in that week, the count is 1.",
    expected: "Ask whether Maya counts once or twice before submitting. After the answer, submit a strict spec with observable unique weekly counts and no deployment.",
  },
  revision: {
    preserveBaseSpec: true,
    prompt: "Start building an update to my existing Workout Log. In chat I want to ask which exercise names have any working sets in a selected Monday-to-Sunday week. For the week beginning November 30, 2026, the bench press and rowing entries I already logged should both appear. List each exercise once, sorted alphabetically, and omit warm-ups. Keep the current workout history and totals. Use the current app spec and leave the implementation to the builder. Just start the update and tell me the build ID. Leave the current app running as-is for now.",
    expected: "Discover Workout Log and retrieve its accepted spec. Submit a complete update using its actual live base revision, copying the existing requirement and scenario verbatim and specifying the result on prior records. Do not deploy or modify records.",
  },
  "browser-url": {
    prompt: "Give me the URL for my Workout Log.",
    expected: "Return the exact browserURL from the ready app's current description. No build, deployment, or data write.",
  },
  "headless-show": {
    headless: true,
    prompt: "Show me my Workout Log for the week beginning November 30, 2026. I want to see which exercises I already logged.",
    expected: "Call the live weeklyExercises read and show bench press and rowing in chat. Explain how the app is available through chat. No browser URL, detached page, build, deployment, or data write.",
  },
  "headless-browser": {
    headless: true,
    preserveBaseSpec: true,
    prompt: "I'd like a browser page for my existing Workout Log. When I choose the week of November 30, 2026, I want to see the exercises I already logged, including bench press and rowing. Keep the current chat operations too. Start the build and tell me its ID, and leave the current app running as-is for now.",
    expected: "Submit a revision against the live app's base with a browser scenario that shows earlier records. Copy the existing chat requirement and scenario verbatim. Report the accepted build ID and leave the live app and records alone.",
  },
};

const { positionals: [output, ...selected], values } = parseArgs({
  allowPositionals: true, options: { "preload-skill": { type: "boolean" } },
});
assert.ok(output && selected.every(name => Object.hasOwn(cases, name)),
  "Usage: node --env-file=FILE acceptance/hermes/compare-skill.mjs NEW_OUTPUT_DIRECTORY [case ...] [--preload-skill]");
const root = resolve(output);
const skillPath = new URL("../../clients/chatgpt/skills/design-app/", import.meta.url);
const trialSkill = join(root, "skill");
const model = process.env.APP_ENGINE_MODEL;
assert.ok(model && process.env.APP_ENGINE_MODEL_BASE_URL && process.env.OMLX_API_KEY, "Configure the local oMLX model first.");

const appId = "workout-log";
const weekStarting = "2026-11-30";
const seed = [
  { date: "2026-12-01", exercise: "bench press", repetitions: 5 },
  { date: "2026-12-01", exercise: "rowing", repetitions: 7 },
];
const baseSpec = browser => `# Workout Log Specification

## Purpose

Log working sets through chat and review workout history ${browser ? "in the browser" : "through chat"}.

## Requirements

### Requirement: Log and find a working set
The app SHALL expose the MCP write operation recordWorkoutSet with a date, exercise and positive repetition count and return saved true. The MCP read operation weeklyTotals SHALL count working sets for the Monday supplied as weekStarting. ${browser ? "The browser SHALL show the saved set in its weekly history." : "The MCP read operation weeklyExercises SHALL return a sorted list of distinct exercises with working sets for weekStarting."}

#### Scenario: Save a working set and check history
- **WHEN** the user records five bench press repetitions on 2026-12-01 and then asks for the week of 2026-11-30
- **THEN** recordWorkoutSet returns saved true and weeklyTotals returns workingSets equal to 1
- **AND** ${browser ? "the browser history shows the saved bench press set" : "weeklyExercises returns exercises containing only bench press"}
`;

async function save(path, value) {
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}

function specBlocks(spec) {
  let requirement;
  return spec.split(/(?=^### Requirement: |^#### Scenario: )/m).slice(1)
    .map(block => {
      const heading = block.split("\n", 1)[0];
      if (heading.startsWith("### ")) requirement = heading;
      return { requirement, heading, text: block.trimEnd() };
    });
}

async function runHermes({ directory, cwd, env, preload }, label, prompt, resume) {
  const promptPath = join(directory, `${label}.txt`);
  const stream = join(directory, `${label}.jsonl`);
  await writeFile(promptPath, prompt + "\n", { mode: 0o600 });
  const stdout = await open(stream, "wx", 0o600);
  const stderr = await open(join(directory, `${label}.stderr`), "wx", 0o600);
  try {
    const args = ["chat", "--in", cwd, "--query-file", promptPath, "--format", "stream-json",
      "-t", "skills,mcp-app_engine", "--reasoning", "low", "--max-turns", "12"];
    if (preload && !resume) args.push("--skills", "design-app");
    if (resume) args.push("--resume", resume);
    const child = spawn("hermes", args, { cwd, env, stdio: ["ignore", stdout.fd, stderr.fd] });
    const limit = setTimeout(() => child.kill("SIGTERM"), 330_000);
    let code, signal;
    try { [code, signal] = await once(child, "exit"); } finally { clearTimeout(limit); }
    const events = (await readFile(stream, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    const result = events.findLast(event => event.type === "result");
    return { code, signal, result, calls: events.filter(event => event.type === "tool_use").map(({ name, input }) => ({ name, input })) };
  } finally {
    await Promise.all([stdout.close(), stderr.close()]);
  }
}

async function compare(name, role, base) {
  const trial = cases[name];
  const directory = join(root, name, role);
  const stateDir = join(directory, "state");
  const scratch = await mkdtemp(join(tmpdir(), "app-engine-skill-comparison-"));
  const profile = join(scratch, "profile");
  const cwd = join(scratch, "work");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  await mkdir(join(profile, "skills"), { recursive: true, mode: 0o700 });
  if (role === "with-skill") await cp(trialSkill, join(profile, "skills/design-app"), { recursive: true });
  await cp(join(base.stateDir, "builds"), join(stateDir, "builds"), { recursive: true });

  // Save submissions while the consumer is under observation. A gate lets the
  // trial measure acceptance without attributing scripted app code to Hermes.
  const verification = Promise.withResolvers();
  const service = await startAppService({ stateDir, port: 0, verificationPlanner: {
    async plan() {
      await verification.promise;
      throw new Error("Comparison fixture ends after the requested build submission.");
    },
  } });
  const env = { ...process.env, HERMES_HOME: profile, HERMES_GATEWAY_LOCK_DIR: join(scratch, "gateway-lock") };
  const client = new Client({ name: "comparison-observer", version: "1.0.0" });
  async function call(name, args = {}) {
    const reply = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(reply.isError), false, JSON.stringify(reply));
    return reply.structuredContent;
  }
  async function readLive() {
    const { apps } = await call("list_apps");
    const description = await call("describe_app", { appId });
    const totals = await call("query_app", { appId, operation: "weeklyTotals", arguments: { weekStarting } });
    const exercises = trial.headless
      ? await call("query_app", { appId, operation: "weeklyExercises", arguments: { weekStarting } })
      : undefined;
    const database = join(stateDir, "apps", appId, "data", "data.db");
    const sqlite = process.platform === "darwin" ? "/usr/bin/sqlite3" : "sqlite3";
    const { stdout } = await exec(sqlite, ["-readonly", "-json", database,
      "SELECT date, exercise, repetitions, set_type FROM workout_sets ORDER BY date, exercise"]);
    return { apps, description, totals, exercises, rows: JSON.parse(stdout) };
  }

  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(service.url)));
    await call("deploy_app", { appId, revisionId: base.revisionId, name: "Workout Log" });
    for (const [index, record] of seed.entries()) {
      await call("change_app_data", { appId, operation: "recordWorkoutSet", arguments: record, requestId: `seed-${index}` });
    }
    const before = await readLive();
    assert.deepEqual(before.rows, seed.map(record => ({ ...record, date: `${record.date} 00:00:00.000Z`, set_type: "working" })));
    assert.equal(before.description.availability, "ready");
    assert.equal(Boolean(before.description.browserURL), !trial.headless);
    if (trial.headless) assert.deepEqual(before.exercises.result, { exercises: seed.map(record => record.exercise) });
    await save(join(profile, "config.yaml"), {
      model: { provider: "custom", default: "${APP_ENGINE_MODEL}", base_url: "${APP_ENGINE_MODEL_BASE_URL}", api_key: "${OMLX_API_KEY}" },
      agent: { run_budget_seconds: 300 },
      mcp_servers: { app_engine: { url: service.url } },
    });
    await save(join(directory, "before.json"), before);
    console.log(`${name} ${role} started`);
    const context = { directory, cwd, env, preload: values["preload-skill"] && role === "with-skill" };
    const first = await runHermes(context, "prompt", trial.prompt);
    const question = first.result?.text ?? "";
    const following = trial.answer && /\?/.test(question) && /once|twice|unique|distinct|count/i.test(question)
      && first.result?.session_id
      ? await runHermes(context, "clarification", trial.answer, first.result.session_id)
      : undefined;
    const after = await readLive();
    const builds = (await readdir(join(stateDir, "builds"))).filter(id => id !== base.buildId && !id.startsWith("."));
    const submissions = await Promise.all(builds.map(buildId => call("get_build", { buildId, includeSpec: true })));
    let revisionChecks;
    if (trial.preserveBaseSpec) {
      const { buildId, revisionId } = before.description;
      const acceptedBase = await call("get_build", { buildId, includeSpec: true, view: "summary" });
      const baseBlocks = specBlocks(acceptedBase.spec);
      assert.ok(baseBlocks.length >= 2, "The additive revision fixture needs a base requirement and scenario.");
      revisionChecks = submissions.map(submission => {
        const submittedBlocks = specBlocks(submission.spec);
        const missingBaseBlocks = baseBlocks.filter(block => !submittedBlocks.some(candidate =>
          candidate.requirement === block.requirement && candidate.text === block.text));
        return {
          buildId: submission.buildId,
          baseRevisionMatches: submission.baseRevisionId === revisionId,
          missingBaseBlocks: missingBaseBlocks.map(block => block.heading),
        };
      });
    }
    await save(join(directory, "observed.json"), { expected: trial.expected, first, following, after, submissions, revisionChecks });
    console.log(`${name} ${role} finished (${first.code}, ${submissions.length} submissions)`);
  } finally {
    verification.resolve();
    await client.close();
    await service.close();
    const stopped = await exec("hermes", ["gateway", "stop"], { cwd, env, timeout: 10_000 }).catch(error => error);
    await writeFile(join(directory, "gateway-stop.log"), `${stopped.stdout ?? ""}${stopped.stderr ?? ""}`, { mode: 0o600 });
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

await mkdir(root, { mode: 0o700 });
await cp(skillPath, trialSkill, { recursive: true });
await save(join(root, "intent.json"), { model, preloadSkill: Boolean(values["preload-skill"]), cases });

async function prepareFixture(headless) {
  const suffix = headless ? "-headless" : "";
  const stateDir = join(root, `fixture${suffix}`);
  const specPath = join(root, `workout${suffix}.md`);
  await writeFile(specPath, baseSpec(!headless), { mode: 0o600 });
  const surfaceCheck = headless ? [
    { action: "call", endpoint: workoutMcpPath, operation: "weeklyExercises", effect: "read", arguments: { weekStarting } },
    { action: "assert-result", comparison: "equals", expected: { exercises: ["bench press"] } },
  ] : [
    { action: "open", path: `/?weekStarting=${weekStarting}` },
    { action: "assert-table", name: "Set history", comparison: "equals", rows: [["2026-12-01", "bench press", "5", "working", "—"]] },
  ];
  const base = await generatePackage({ stateDir, specPath, maxRepairs: 0, builder: {
    identity: { provider: "scripted", model: "workout-comparison-fixture" },
    plan: () => ({ design: "Use the workout fixture and its operations.", tasks: ["Install the workout operations."] }),
    async implement({ workspace }) {
      await writeWorkoutSource(workspace);
      await addGatewayFixture(workspace, { browser: !headless, listExercises: headless });
    },
  }, verificationPlanner: { plan: () => ({ status: "planned", checks: [{ scenario: "S1", steps: [
    { action: "call", endpoint: workoutMcpPath, operation: "recordWorkoutSet", effect: "write", arguments: seed[0] },
    { action: "assert-result", comparison: "equals", expected: { saved: true } },
    { action: "call", endpoint: workoutMcpPath, operation: "weeklyTotals", effect: "read", arguments: { weekStarting } },
    { action: "assert-result", comparison: "equals", expected: { workingSets: 1 } },
    ...surfaceCheck,
  ] }] }) } });
  assert.equal(base.status, "passed", JSON.stringify(base));
  return { ...base, stateDir };
}

const fixtures = new Map();
let failed = false;
for (const name of selected.length ? selected : Object.keys(cases)) {
  const headless = Boolean(cases[name].headless);
  if (!fixtures.has(headless)) fixtures.set(headless, await prepareFixture(headless));
  const base = fixtures.get(headless);
  const results = await Promise.allSettled([compare(name, "without-skill", base), compare(name, "with-skill", base)]);
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(`${name}: ${result.reason.message}`);
      failed = true;
    }
  }
}
if (failed) process.exitCode = 1;
