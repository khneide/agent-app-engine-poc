import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { inspect, isDeepStrictEqual } from "node:util";
import { appOriginURL, appWriteReceipt, connectAppMcp } from "./app-mcp.mjs";
import { launchPackage } from "./runtime.mjs";
import { beginConfirmation, respondConfirmation } from "./verification-confirmation.mjs";
import { rgbColor } from "./verification-browser-outcomes.mjs";
import { observeNotFound } from "./verification-not-found.mjs";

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

function assertObservation(entry, expected, observed, comparison = "equals",
  matches = comparison === "equals" ? isDeepStrictEqual : contains) {
  Object.assign(entry, { expected, observed: observed ?? (observed === null ? null : { missing: true }), comparison });
  if (!matches(observed, expected)) throw observationError(expected, entry.observed);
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

function assertResult(step, entry, source) {
  const path = step.path ?? [];
  const value = field(source?.value, path);
  try {
    const observed = step.action === "assert-count"
      ? Array.isArray(value) ? value.length : { expectedType: "array", value }
      : value;
    assertObservation(entry, step.expected, observed, step.comparison);
  } catch (error) {
    addResultContext(error, entry, source, path);
    throw error;
  }
}

function addResultContext(error, entry, source, path) {
  if (!source?.operation) return;
  const { operation, callStep } = source;
  const container = resultContainer(source.value, path);
  entry.source = { operation, callStep, ...(container && { container }) };
  error.message += ` MCP operation ${JSON.stringify(operation)} supplied the result.`;
  if (container?.arrayLength !== undefined) error.message += ` The returned array had length ${container.arrayLength}.`;
}

function identity(value) {
  return (typeof value === "string" && value.length > 0) || Number.isFinite(value);
}

function byIdentity(values, path, stage) {
  const indexed = new Map();
  for (const value of values) {
    const key = field(value, path);
    if (!identity(key) || indexed.has(key)) {
      throw observationError(`${stage} records with unique string or number identities at ${JSON.stringify(path)}`, key ?? "missing");
    }
    indexed.set(key, value);
  }
  return indexed;
}

function collectionChange(before, after, { identity: identityPath, ordered }) {
  if (identityPath) {
    const earlier = byIdentity(before, identityPath, "before");
    const latest = byIdentity(after, identityPath, "after");
    const removed = [...earlier.keys()].filter(key => !latest.has(key));
    const added = [...latest.keys()].filter(key => !earlier.has(key));
    const changed = [...latest.keys()].filter(key => earlier.has(key)
      && !isDeepStrictEqual(earlier.get(key), latest.get(key)));
    const orderPreserved = !ordered || isDeepStrictEqual([...earlier.keys()].filter(key => latest.has(key)), [...latest.keys()]);
    return { removed: removed.length, added: added.length, changed: changed.length, orderPreserved,
      removedIdentities: removed.slice(0, 8), addedIdentities: added.slice(0, 8), changedIdentities: changed.slice(0, 8) };
  }
  const unmatched = [...before];
  let added = 0;
  for (const value of after) {
    const index = unmatched.findIndex(previous => isDeepStrictEqual(previous, value));
    if (index < 0) added += 1;
    else unmatched.splice(index, 1);
  }
  let next = 0;
  if (ordered) {
    for (const value of before) {
      if (next < after.length && isDeepStrictEqual(value, after[next])) next += 1;
    }
  }
  return { removed: unmatched.length, added, changed: 0, orderPreserved: !ordered || next === after.length };
}

function assertCollectionChange(step, entry, saved) {
  const expected = { removed: step.removed, added: 0, changed: 0 };
  if (step.target) {
    const target = field(saved.get(step.target.result)?.value, step.target.path);
    if (!identity(target)) throw observationError("a saved string or number target identity", target ?? "missing");
    expected.removedIdentities = [target];
  }
  if (step.ordered) expected.orderPreserved = true;
  const earlier = saved.get(step.before);
  const current = saved.get(step.after);
  if (earlier?.tableURL !== current?.tableURL) {
    throw observationError(earlier?.tableURL, current?.tableURL);
  }
  const path = step.path ?? [];
  try {
    const before = field(earlier?.value, path);
    const after = field(current?.value, path);
    const beforeCount = Array.isArray(before) ? before.length : null;
    const afterCount = Array.isArray(after) ? after.length : null;
    const counts = { beforeCount, afterCount };
    if (beforeCount === null || afterCount === null) throw observationError("before and after arrays", counts);
    const observed = { ...counts, ...collectionChange(before, after, step) };
    if ((step.minRemaining ?? 0) > afterCount) throw observationError({ ...expected, minRemaining: step.minRemaining }, observed);
    assertObservation(entry, expected, observed, "contains");
  } catch (error) {
    addResultContext(error, entry, current, path);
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

function browserScope(page, row) {
  if (!row) return page;
  const rows = dataRows(page, visibleTable(page, row.table));
  if (row.text === undefined) return rows.nth(row.index);
  return rows.filter({ has: page.getByText(row.text, { exact: true }).filter({ visible: true }) });
}

function namedRole(scope, { role = "button", name }) {
  return scope.getByRole(role, { name, exact: true });
}

async function observeVisibleTarget(scope, locator, row, property) {
  if (row?.text !== undefined) {
    const visibleRows = await scope.count();
    if (visibleRows !== 1) return { visibleRows };
  }
  return locator.filter({ visible: true }).evaluateAll((elements, property) => {
    const visible = elements.filter(element => element.checkVisibility({
      opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true,
    }));
    if (visible.length !== 1) return { visibleTargets: visible.length };
    const [element] = visible;
    return property ? getComputedStyle(element).getPropertyValue(property) : element.innerText?.trim() ?? "";
  }, property);
}

async function positionedCells(cells) {
  return cells.evaluateAll(elements => elements.map(cell => {
    const ariaIndex = cell.getAttribute("aria-colindex");
    const index = ariaIndex !== null ? Number(ariaIndex) - 1 : cell.cellIndex
      ?? Array.from(cell.parentElement.children).filter(sibling =>
        /^(?:cell|rowheader|columnheader|gridcell)$/.test(sibling.getAttribute("role"))).indexOf(cell);
    return { index, text: cell.innerText.trim() };
  }));
}

async function namedTableRows(table, rows, columns) {
  const headers = await Promise.all(columns.map(name => positionedCells(
    table.getByRole("columnheader", { name, exact: true }).filter({ visible: true }),
  )));
  const missingColumns = columns.filter((_, index) => headers[index].length === 0);
  const ambiguousColumns = columns.filter((_, index) => headers[index].length > 1);
  if (missingColumns.length || ambiguousColumns.length) return { missingColumns, ambiguousColumns };
  const positions = headers.map(([cell]) => cell.index);
  const hasSpans = await table.locator("[colspan], [rowspan], [aria-colspan], [aria-rowspan]")
    .evaluateAll(elements => elements.some(element => ["colspan", "rowspan", "aria-colspan", "aria-rowspan"]
      .some(attribute => element.hasAttribute(attribute) && Number(element.getAttribute(attribute)) !== 1)));
  if (hasSpans || positions.some(index => !Number.isSafeInteger(index) || index < 0)
      || new Set(positions).size !== positions.length) {
    return { ambiguousColumnLayout: columns };
  }
  return Promise.all(rows.map(async row => {
    const cells = await positionedCells(dataCells(row));
    return positions.map(index => {
      const matches = cells.filter(cell => cell.index === index);
      return matches.length === 1 ? matches[0].text : { matchingCells: matches.length };
    });
  }));
}

async function tableRows(page, table, { allowMissing, columns }) {
  const matches = await table.count();
  if (matches === 0) return allowMissing ? [] : { missing: true };
  if (matches !== 1) return { matchingTables: matches };
  const rows = await dataRows(page, table).all();
  if (columns) return namedTableRows(table, rows, columns);
  return Promise.all(rows.map(async row => (await dataCells(row).allInnerTexts()).map(text => text.trim())));
}

async function navigate(page, origin, path) {
  const response = await page.goto(appOriginURL(origin, path).href);
  if (!response?.ok() || new URL(page.url()).origin !== origin) {
    throw observationError(`successful app navigation to ${path}`, response ? `HTTP ${response.status()}` : "no response");
  }
}

async function snapshotTable(browser, origin, step, entry) {
  const page = step.path ? await browser.context.newPage() : browser.page;
  try {
    async function readRows() {
      if (step.path) await navigate(page, origin, step.path);
      return tableRows(page, visibleTable(page, step.name), step);
    }
    const rows = step.expectedCount === undefined ? await readRows() : await pollAssertion(readRows,
      observed => Array.isArray(observed) && observed.length === step.expectedCount);
    if (!Array.isArray(rows)) throw observationError("one visible collection table", rows);
    if (step.expectedCount !== undefined) assertObservation(entry, step.expectedCount, rows.length);
    return { value: rows, tableURL: page.url() };
  } finally {
    if (step.path) await page.close();
  }
}

function rowSubsets(observed, expected) {
  return Array.isArray(observed) && observed.length === expected.length
    && expected.every((cells, index) => contains(observed[index], cells));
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
  let deployment, browser, lastResult, confirmation, port;
  let activePackage = transition ? basePackageDir : packageDir;

  async function start() {
    deployment = await launchPackage({ packageDir: activePackage, dataDir, env, port });
    port = deployment.port;
    await deployment.ready();
  }

  async function stop() {
    await confirmation?.native?.dismiss().catch(() => {});
    confirmation = undefined;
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
    if (step.expectNotFound) {
      const { expected, observed, matched } = observeNotFound(step.expectNotFound, args, response, operation);
      Object.assign(entry, { expected, observed });
      if (!matched) throw observationError(expected, observed);
      entry.notFound = observed;
    }
    const expected = step.expectError ? "tool error" : "successful tool result";
    const observed = response.isError ? "tool error" : "successful tool result";
    if (!step.expectNotFound && expected !== observed) {
      throw observationError(expected, { outcome: observed, content: response.content });
    }
    lastResult = { operation: step.operation, callStep: result.steps.length, value: response.structuredContent ?? response.content };
    if (entry.phase === "candidate" && requestId && !response.isError) {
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

  function control(page, step) {
    return namedRole(browserScope(page, step.row), step);
  }

  async function execute(step, entry) {
    const page = browser?.page;
    switch (step.action) {
      case "call":
        await callStep(step, entry);
        break;
      case "assert-result":
      case "assert-count":
        assertResult(step, entry, step.result ? saved.get(step.result) : lastResult);
        break;
      case "assert-collection-change":
        assertCollectionChange(step, entry, saved);
        break;
      case "restart":
        deployment.assertRunning();
        await stop();
        await start();
        break;
      case "open": {
        browser ??= await openBrowser(await getBrowser(), deployment.baseURL);
        await navigate(browser.page, deployment.baseURL, step.path);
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
        await control(page, step).click();
        break;
      case "snapshot-table":
        saved.set(step.saveAs, await snapshotTable(browser, deployment.baseURL, step, entry));
        break;
      case "begin-confirmation": {
        confirmation = await beginConfirmation(page, control(page, step), step, observationError);
        entry.observed = { kind: confirmation.native ? "native" : "page", message: confirmation.message };
        break;
      }
      case "respond-confirmation":
        await respondConfirmation(page, confirmation, step, observationError);
        confirmation = undefined;
        break;
      case "assert-visible": {
        const expected = step.count ?? 1;
        const locator = page.getByText(step.text, { exact: true }).filter({ visible: true });
        const observed = await pollAssertion(() => locator.count(), count => expected === count);
        assertObservation(entry, expected, observed);
        break;
      }
      case "assert-text": {
        const scope = browserScope(page, step.row);
        const locator = namedRole(scope, step);
        if (step.row) entry.row = step.row;
        const matches = step.comparison === "equals" ? isDeepStrictEqual : contains;
        const observed = await pollAssertion(
          () => observeVisibleTarget(scope, locator, step.row),
          text => matches(text, step.expected),
        );
        assertObservation(entry, step.expected, observed, step.comparison);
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
        const scope = browserScope(page, step.row);
        const locator = step.target ? namedRole(scope, step.target) : scope.getByText(step.text, { exact: true });
        const observed = await pollAssertion(
          () => observeVisibleTarget(scope, locator, step.row, property),
          color => color === expected,
        );
        assertObservation(entry, expected, observed);
        break;
      }
      case "assert-table": {
        const locator = visibleTable(page, step.name);
        const matches = step.cellComparison ? rowSubsets : step.comparison === "equals" ? isDeepStrictEqual : contains;
        const observed = await pollAssertion(() => tableRows(page, locator, step), rows => matches(rows, step.rows));
        if (step.columns) entry.columns = step.columns;
        if (step.cellComparison) entry.cellComparison = step.cellComparison;
        assertObservation(entry, step.rows, observed, step.comparison, matches);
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
      const label = step.operation ?? step.label ?? step.name ?? step.target?.name ?? step.text ?? step.path ?? step.after;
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
