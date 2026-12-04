import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { inspect, isDeepStrictEqual } from "node:util";
import { appOriginURL, appWriteReceipt, connectAppMcp } from "./app-mcp.mjs";
import { launchPackage } from "./runtime.mjs";
import { rgbColor } from "./verification-browser-outcomes.mjs";

const timeout = 5000;
const resultPreviewLimit = 240;

function observationError(expected, observed) {
  return Object.assign(new Error(`Expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}.`),
    { expected, observed });
}

function field(value, path = []) {
  for (const key of path) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

function contains(observed, expected) {
  if (typeof observed === "string" && typeof expected === "string") return observed.includes(expected);
  if (Array.isArray(observed) && Array.isArray(expected)) {
    const remaining = [...observed];
    return expected.every(value => {
      const index = remaining.findIndex(item => isDeepStrictEqual(item, value));
      if (index < 0) return false;
      remaining.splice(index, 1);
      return true;
    });
  }
  if (observed && expected && typeof observed === "object" && typeof expected === "object"
      && !Array.isArray(observed) && !Array.isArray(expected)) {
    return Object.entries(expected).every(([key, value]) => Object.hasOwn(observed, key)
      && (isDeepStrictEqual(observed[key], value) || (value && typeof value === "object" && contains(observed[key], value))));
  }
  return false;
}

function assertObservation(entry, expected, observed, comparison = "equals") {
  const matches = comparison === "equals" ? isDeepStrictEqual(observed, expected) : contains(observed, expected);
  Object.assign(entry, { expected, observed: observed ?? (observed === null ? null : { missing: true }), comparison });
  if (!matches) throw observationError(expected, entry.observed);
}

function resultContainer(value, path) {
  let array, object;
  for (let depth = 0; value && typeof value === "object"; depth += 1) {
    if (Array.isArray(value)) array = { value, depth };
    else object = { value, depth };
    if (depth === path.length) break;
    value = field(value, [path[depth]]);
  }
  const container = array ?? object;
  if (!container) return;
  const preview = inspect(container.value, {
    depth: 1, maxArrayLength: 3, maxStringLength: 80, breakLength: Infinity,
  });
  return {
    path: path.slice(0, container.depth),
    ...(array && { arrayLength: array.value.length }),
    preview: preview.length > resultPreviewLimit ? `${preview.slice(0, resultPreviewLimit - 1)}…` : preview,
  };
}

function assertMcpResult(step, entry, source) {
  const path = step.path ?? [];
  try {
    assertObservation(entry, step.expected, field(source?.value, path), step.comparison);
  } catch (error) {
    if (source) {
      const { operation, callStep } = source;
      const container = resultContainer(source.value, path);
      entry.source = { operation, callStep, ...(container && { container }) };
      error.message += ` MCP operation ${JSON.stringify(operation)} supplied the result.`;
      if (container?.arrayLength !== undefined) error.message += ` The returned array had length ${container.arrayLength}.`;
    }
    throw error;
  }
}

async function openBrowser(browser, baseURL) {
  const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
  try {
    context.setDefaultTimeout(timeout);
    await context.route("**/*", route => {
      // Fetch upstream here and fulfill with a single response. A route.continue
      // redirect can skip further interception and reach a different origin.
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      return route.fetch({ maxRedirects: 0 }).then(
        response => {
          const location = response.headers().location;
          if (location && new URL(location, url).origin !== baseURL) return route.abort();
          return route.fulfill({ response });
        },
        () => route.abort(),
      );
    });
    await context.routeWebSocket("**/*", socket => socket.close());
    return { context, page: await context.newPage() };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function pollAssertion(observe, predicate) {
  const deadline = Date.now() + timeout;
  let value;
  do {
    value = await observe();
    if (predicate(value) || Date.now() >= deadline) return value;
    await delay(50);
  } while (true);
}

function dataCells(scope) {
  return scope.getByRole("cell").or(scope.getByRole("rowheader")).filter({ visible: true });
}

function dataRows(page, table) {
  return table.getByRole("row").filter({ visible: true, has: dataCells(page) });
}

function visibleTable(page, name) {
  return page.getByRole("table", { name, exact: true }).filter({ visible: true });
}

async function tableRows(page, table, allowMissing) {
  const matches = await table.count();
  if (matches === 0) return allowMissing ? [] : { missing: true };
  if (matches !== 1) return { matchingTables: matches };
  const rows = await dataRows(page, table).all();
  return Promise.all(rows.map(async row => (await dataCells(row).allInnerTexts()).map(text => text.trim())));
}

async function sampleCheck(item, check, { packageDir, basePackageDir, dataRoot, env, getBrowser }) {
  const transition = Boolean(item.baseSteps);
  const result = {
    check, scenario: item.scenario.name, scenarioId: item.scenario.id,
    phase: transition ? "transition" : item.inherited ? "retained" : "candidate",
    status: "passed", steps: [],
  };
  const dataDir = await mkdtemp(join(dataRoot, "scenario-"));
  const saved = new Map();
  const clients = new Map();
  let deployment, browser, lastResult, port;
  let activePackage = transition ? basePackageDir : packageDir;

  async function start() {
    deployment = await launchPackage({ packageDir: activePackage, dataDir, env, port });
    port = deployment.port;
    await deployment.ready();
  }

  async function stop() {
    const connections = [browser?.context.close(), ...Array.from(clients.values(), async connection => (await connection).close())];
    browser = undefined;
    clients.clear();
    lastResult = undefined;
    const outcomes = await Promise.allSettled(connections);
    await deployment?.stop();
    deployment = undefined;
    const rejected = outcomes.find(outcome => outcome.status === "rejected");
    if (rejected) throw rejected.reason;
  }

  async function callStep(step, entry) {
    const endpoint = step.endpoint ?? "/mcp";
    if (!clients.has(endpoint)) clients.set(endpoint, connectAppMcp(deployment.baseURL, endpoint));
    const connection = await clients.get(endpoint);
    const { operations } = connection;
    if (entry.phase === "candidate") {
      const unsafe = [...operations.values()].find(({ definition }) => definition.effect === "write" && !definition.idempotent);
      if (unsafe) {
        const error = observationError("all declared writes to support transactional receipts", unsafe.definition.name);
        error.message += " In tools/list, set annotations.idempotentHint to true for this operation when it uses the app-engine-write.js receipt helper. Verification checks the applied write and its replay.";
        throw error;
      }
    }
    const operation = operations.get(step.operation)?.definition;
    if (!operation) throw observationError(`declared MCP operation ${step.operation}`, [...operations.keys()]);
    if (operation.effect !== step.effect) throw observationError(`${step.effect} effect on ${step.operation}`, operation.effect);
    const args = { ...step.arguments };
    for (const { argument, result, path } of step.fromResults ?? []) {
      const value = field(saved.get(result)?.value, path);
      if (value === undefined) throw observationError(`saved result ${result} at ${JSON.stringify(path)}`, "missing");
      Object.defineProperty(args, argument, { value, enumerable: true, configurable: true });
    }
    const requestId = step.effect === "write" ? randomUUID() : undefined;
    const response = await connection.call(step.operation, args, requestId);
    const expected = step.expectError ? "tool error" : "successful tool result";
    const observed = response.isError ? "tool error" : "successful tool result";
    if (expected !== observed) throw observationError(expected, { outcome: observed, content: response.content });
    lastResult = { operation: step.operation, callStep: result.steps.length, value: response.structuredContent ?? response.content };
    if (entry.phase === "candidate" && requestId && !step.expectError) {
      if (appWriteReceipt(response, requestId).replayed) throw observationError("an applied write", "a replay");
      const replay = await connection.call(step.operation, args, requestId);
      if (replay.isError) throw observationError("a successful write replay", replay.content);
      if (!appWriteReceipt(replay, requestId).replayed) throw observationError("a recorded replay", "another applied write");
      const result = { structuredContent: response.structuredContent, content: response.content };
      assertObservation(entry, result, { structuredContent: replay.structuredContent, content: replay.content });
      entry.replayVerified = true;
    }
    if (step.saveAs) saved.set(step.saveAs, lastResult);
    if (step.expectError) Object.assign(entry, { expected, observed });
  }

  async function execute(step, entry) {
    const page = browser?.page;
    switch (step.action) {
      case "call":
        await callStep(step, entry);
        break;
      case "assert-result":
        assertMcpResult(step, entry, step.result ? saved.get(step.result) : lastResult);
        break;
      case "restart":
        deployment.assertRunning();
        await stop();
        await start();
        break;
      case "open": {
        browser ??= await openBrowser(await getBrowser(), deployment.baseURL);
        const response = await browser.page.goto(appOriginURL(deployment.baseURL, step.path).href);
        if (!response?.ok() || new URL(browser.page.url()).origin !== deployment.baseURL) {
          throw observationError(`successful app navigation to ${step.path}`, response ? `HTTP ${response.status()}` : "no response");
        }
        break;
      }
      case "fill":
        await page.getByLabel(step.label, { exact: true }).fill(step.value);
        break;
      case "select":
        await page.getByLabel(step.label, { exact: true }).selectOption({ label: step.option });
        break;
      case "check":
        await page.getByLabel(step.label, { exact: true }).setChecked(step.checked);
        break;
      case "click":
        await page.getByRole(step.role, { name: step.name, exact: true }).click();
        break;
      case "assert-visible": {
        const expected = step.count ?? 1;
        const locator = page.getByText(step.text, { exact: true }).filter({ visible: true });
        const observed = await pollAssertion(() => locator.count(), count => expected === count);
        assertObservation(entry, expected, observed);
        break;
      }
      case "assert-text": {
        const locator = page.getByRole(step.role, { name: step.name, exact: true });
        const matches = step.comparison === "equals" ? isDeepStrictEqual : contains;
        const observed = await pollAssertion(() => locator.innerText(), text => matches(text.trim(), step.expected));
        assertObservation(entry, step.expected, observed.trim(), step.comparison);
        break;
      }
      case "assert-value": {
        const locator = page.getByLabel(step.label, { exact: true });
        const observed = await pollAssertion(() => locator.inputValue(), value => value === step.expected);
        assertObservation(entry, step.expected, observed);
        break;
      }
      case "assert-color": {
        const property = step.property ?? "color";
        const expected = rgbColor(step.expected);
        Object.assign(entry, { expected, property, ...(step.row && { row: step.row }) });
        const scope = step.row ? dataRows(page, visibleTable(page, step.row.table)).nth(step.row.index) : page;
        const locator = scope.getByText(step.text, { exact: true }).filter({ visible: true });
        const observed = await pollAssertion(
          () => locator.evaluate((element, key) => getComputedStyle(element).getPropertyValue(key), property),
          color => color === expected,
        );
        assertObservation(entry, expected, observed);
        break;
      }
      case "assert-table": {
        const locator = visibleTable(page, step.name);
        const matches = step.comparison === "equals" ? isDeepStrictEqual : contains;
        const observed = await pollAssertion(() => tableRows(page, locator, step.allowMissing), rows => matches(rows, step.rows));
        assertObservation(entry, step.rows, observed, step.comparison);
        break;
      }
      default:
        throw new Error(`Unsupported acceptance action ${JSON.stringify(step.action)}.`);
    }
    if (browser && new URL(browser.page.url()).origin !== deployment.baseURL) {
      throw observationError("browser to stay on the app origin", browser.page.url());
    }
  }

  let phase = transition ? "base" : "candidate";
  async function run(steps) {
    for (const step of steps) {
      const label = step.operation ?? step.label ?? step.name ?? step.text ?? step.path;
      const entry = { phase, action: step.action, ...(label !== undefined && { target: label }) };
      result.steps.push(entry);
      try {
        await execute(step, entry);
        entry.status = "passed";
      } catch (error) {
        Object.assign(entry, {
          status: "failed",
          expected: error.expected ?? entry.expected ?? step.expected ?? `successful ${step.action}`,
          observed: error.observed ?? entry.observed ?? error.message,
        });
        throw error;
      }
    }
  }

  try {
    await start();
    if (transition) {
      await run(item.baseSteps);
      await stop();
      phase = "candidate";
      activePackage = packageDir;
      await start();
    }
    await run(item.steps ?? item.candidateSteps);
    deployment.assertRunning();
  } catch (error) {
    Object.assign(result, { status: "failed", failedPhase: phase, message: error.message });
  } finally {
    try {
      await stop();
    } catch (error) {
      Object.assign(result, { status: "failed", message: result.message ?? error.message, cleanupError: error.message });
    }
    await rm(dataDir, { recursive: true, force: true });
  }
  return result;
}

// packageDir and basePackageDir contain only the engine-owned isolated launchers.
// The draft was validated and its retained bytes checked against the frozen digest.
export async function interpretVerification({ plan, identity, packageDir, basePackageDir, env }) {
  let browser;
  async function getBrowser() {
    const { chromium } = await import("playwright");
    browser ??= await chromium.launch({
      chromiumSandbox: true, timeout,
      channel: process.env.APP_ENGINE_BROWSER_CHANNEL || undefined,
      args: [
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      ],
    }).catch(error => {
      throw new Error(`Could not start the verification browser. Install Playwright Chromium or set APP_ENGINE_BROWSER_CHANNEL. ${error.message}`);
    });
    return browser;
  }
  const scenarios = [];
  try {
    for (const [index, item] of plan.cases.entries()) {
      scenarios.push(await sampleCheck(item, index + 1, { packageDir, basePackageDir, env, dataRoot: env.TMPDIR, getBrowser }));
    }
  } finally {
    await browser?.close();
  }
  const line = result => `${result.status === "passed" ? "PASS" : "FAIL"} ${result.scenario} (${result.phase})`;
  const failed = scenarios.filter(result => result.status === "failed");
  return {
    checkDigest: identity.digest, scenarios,
    exitCode: failed.length ? 1 : 0, signal: null,
    stdout: scenarios.filter(result => result.status === "passed").map(line).join("\n"),
    stderr: failed.map(result => `${line(result)} [${result.failedPhase ?? "cleanup"}] — ${result.message}`).join("\n"),
  };
}
