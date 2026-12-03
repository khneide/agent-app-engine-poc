import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { withScenario } from "./lifecycle.mjs";

export const week = "2026-11-30";
export const nextWeek = "2026-12-07";
const date = "2026-12-01";
const bench = [[date, "bench press", "8", "working", "135.5 lb"]];
export const mixed = [
  [date, "squat", "5", "working", "60 kg"],
  [date, "row", "10", "working", "—"],
  [date, "squat", "12", "warm-up", "0 kg"],
];
const fields = ["Date", "Exercise", "Repetitions", "Set type", "Weight"];
const breakdownFields = ["Exercise", "Working sets"];
const timeout = 5000;
const pageTextLimit = 320;

async function describeBrowserPage(baseURL, page, response) {
  if (!page) return "";
  const origin = new URL(baseURL).origin;
  const rootURL = `${origin}/`;
  let details = "";
  if (response) {
    const location = response.url() === rootURL ? ` at ${rootURL}` : " after navigation";
    details += `\nNavigation returned HTTP ${response.status()}${location}.`;
  }
  // Inspect only the disposable candidate's page. Redirect destinations and
  // browser error pages can contain URLs or paths unrelated to this check.
  const text = await page.locator("body").evaluate((body, { origin, limit }) => {
    if (body.ownerDocument.location.origin !== origin) return "";
    return body.innerText.trim()
      .replace(/(?:file:\/\/)?\/(?:private\/(?:tmp|var)|tmp|var\/folders|Users|home)\/[^\s"'<>]+/g, "[local path]")
      .slice(0, limit + 1);
  }, { origin, limit: pageTextLimit }, { timeout: 1000 }).catch(() => "");
  if (text) {
    const sample = text.length > pageTextLimit ? `${text.slice(0, pageTextLimit)}…` : text;
    details += `\nVisible page text: ${JSON.stringify(sample)}`;
  }
  return details;
}

export async function inBrowser(baseURL, phase, exercise) {
  let browser, page, response;
  try {
    browser = await chromium.launch({ channel: process.env.WORKOUT_BROWSER_CHANNEL, timeout: 15_000 });
    page = await browser.newPage();
    page.setDefaultTimeout(timeout);
    response = await page.goto(baseURL);
    await exercise(page);
  } catch (error) {
    const diagnostic = error instanceof ObservationMismatch
      ? error.message
      : `expected to open and use the workout form and history, observed ${error.message}${await describeBrowserPage(baseURL, page, response)}`;
    throw new Error(`browser (${phase}) ${diagnostic}`, { cause: error });
  } finally {
    await browser?.close();
  }
}

export async function viewWeek(page, monday) {
  const selector = page.getByLabel("Week starting", { exact: true });
  const selectedDate = page.getByText(monday).first();
  if (await selector.inputValue() !== monday || !await selectedDate.isVisible()) {
    await selector.fill(monday);
    await page.getByRole("button", { name: "View week", exact: true }).click();
    await selectedDate.waitFor();
  }
}

// Allow for asynchronous form submissions and week changes. Include the last
// actual value in the diagnostic, even when the whole table or total is missing.
class ObservationMismatch extends Error {}

async function expectVisible(description, expected, read) {
  const deadline = Date.now() + timeout;
  let observed;
  do {
    observed = await read();
    if (isDeepStrictEqual(observed, expected)) return;
    await delay(100);
  } while (Date.now() < deadline);
  throw new ObservationMismatch(`expected ${description} ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)}`);
}

function sortRows(rows) {
  return [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

async function visibleHistory(page, exactText) {
  const table = page.getByRole("table", { name: "Set history", exact: true });
  if (!await table.isVisible()) {
    if (await page.getByText(/no (?:sets|entries)\b/i).isVisible()) return [];
    return "no visible Set history table or empty history message";
  }
  const headers = (await table.getByRole("columnheader").allInnerTexts()).map(text => text.trim().toLowerCase());
  const columns = fields.map(name => headers.indexOf(name.toLowerCase()));
  if (columns.includes(-1)) return { headers };
  const rows = table.getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
  const values = [];
  for (const row of await rows.all()) {
    const cells = await row.getByRole("cell").or(row.getByRole("rowheader")).allInnerTexts();
    values.push(columns.map(index => {
      const text = cells[index]?.trim();
      return exactText ? text : text?.toLowerCase();
    }));
  }
  return sortRows(values);
}

export async function expectHistory(page, monday, sets, { exactText = false } = {}) {
  await expectVisible(`history for ${monday} (${fields.join(", ")})`, sortRows(sets), () => visibleHistory(page, exactText));
}

export async function logSets(page, sets, { monday = week, existing = [] } = {}) {
  await viewWeek(page, monday);
  const submitted = [...existing];
  for (const entry of sets) {
    const [day, exercise, repetitions, type, weight] = entry;
    await page.getByLabel("Date", { exact: true }).fill(day);
    await page.getByLabel("Exercise", { exact: true }).fill(exercise);
    await page.getByLabel("Repetitions", { exact: true }).fill(repetitions);
    await page.getByLabel("Set type", { exact: true }).selectOption({ label: type === "working" ? "Working" : "Warm-up" });
    const [amount, unit] = weight.split(" ");
    await page.getByLabel("Weight", { exact: true }).fill(unit ? amount : "");
    if (unit) await page.getByLabel("Weight unit", { exact: true }).selectOption({ label: unit });
    await page.getByRole("button", { name: "Log set", exact: true }).click();
    submitted.push(entry);
    await expectHistory(page, monday, submitted);
  }
}

export async function expectBrowserTotal(page, monday, count) {
  const total = page.getByRole("status", { name: "Working sets", exact: true });
  await expectVisible(`Working sets for ${monday} to be`, String(count), async () => {
    if (!await total.isVisible()) return "no visible Working sets status";
    return (await total.innerText()).trim();
  });
}

export async function expectBrowserBreakdown(page, monday, counts) {
  const table = page.getByRole("table", { name: "Working sets by exercise", exact: true });
  const expected = sortRows(Object.entries(counts).map(([name, count]) => [name, String(count)]));
  await expectVisible(`Working sets by exercise for ${monday} to be`, expected, async () => {
    if (!await table.isVisible()) return "no visible Working sets by exercise table";
    const headers = (await table.getByRole("columnheader").allInnerTexts()).map(text => text.trim());
    const columns = breakdownFields.map(name => headers.indexOf(name));
    if (headers.length !== breakdownFields.length || columns.includes(-1)) return { headers };
    const rows = table.getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
    const values = [];
    for (const row of await rows.all()) {
      if (!await row.isVisible()) return "hidden working-set breakdown row";
      const cells = await row.getByRole("cell").or(row.getByRole("rowheader")).allInnerTexts();
      if (cells.length !== breakdownFields.length) return { cells };
      values.push(columns.map(index => cells[index].trim()));
    }
    return sortRows(values);
  });
}

export async function expectMcpTotal(baseURL, monday, count, phase, countsByExercise) {
  const deadline = AbortSignal.timeout(timeout);
  const transport = new StreamableHTTPClientTransport(new URL("/mcp", baseURL), {
    fetch: (url, init) => fetch(url, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    }),
  });
  const client = new Client({ name: "workout-acceptance", version: "1.0.0" });
  let expected = "successful MCP initialization";
  try {
    await client.connect(transport, { signal: deadline });
    expected = "weeklyTotals in the discovered tools";
    const names = [];
    let cursor;
    do {
      const result = await client.listTools({ cursor }, { signal: deadline });
      names.push(...result.tools.map(tool => tool.name));
      cursor = result.nextCursor;
    } while (cursor && !names.includes("weeklyTotals"));
    if (!names.includes("weeklyTotals")) throw new Error(JSON.stringify(names));
    expected = `weeklyTotals for ${monday} to return structuredContent.workingSets = ${count}`;
    if (countsByExercise !== undefined) {
      expected += ` and structuredContent.workingSetsByExercise = ${JSON.stringify(countsByExercise)}`;
    }
    const result = await client.callTool({ name: "weeklyTotals", arguments: { weekStarting: monday } }, undefined, { signal: deadline });
    if (result.isError || result.structuredContent?.workingSets !== count
        || (countsByExercise !== undefined && !isDeepStrictEqual(result.structuredContent.workingSetsByExercise, countsByExercise))) {
      throw new Error(JSON.stringify(result));
    }
  } catch (error) {
    throw new Error(`MCP (${phase}) expected ${expected}, observed ${error.message}`, { cause: error });
  } finally {
    await client.close();
  }
}

async function benchPress({ baseURL, restart }) {
  await inBrowser(baseURL, "fresh history", async page => {
    await viewWeek(page, week);
    await expectHistory(page, week, []);
    await logSets(page, bench);
  });
  await restart();
  await inBrowser(baseURL, "after restart", async page => {
    await viewWeek(page, week);
    await expectHistory(page, week, bench);
  });
}

async function workingSets({ baseURL, restart }) {
  await inBrowser(baseURL, "before restart", async page => {
    await logSets(page, mixed);
    await expectBrowserTotal(page, week, 2);
  });
  await expectMcpTotal(baseURL, week, 2, "before restart");
  await restart();
  await inBrowser(baseURL, "after restart", async page => {
    await viewWeek(page, week);
    await expectHistory(page, week, mixed);
    await expectBrowserTotal(page, week, 2);
  });
  await expectMcpTotal(baseURL, week, 2, "after restart");
}

async function emptyWeek({ baseURL }) {
  await inBrowser(baseURL, "empty week after populated week", async page => {
    await logSets(page, mixed);
    await expectBrowserTotal(page, week, 2);
    await viewWeek(page, nextWeek);
    await expectBrowserTotal(page, nextWeek, 0);
    await expectHistory(page, nextWeek, []);
  });
  await expectMcpTotal(baseURL, nextWeek, 0, "empty week after populated week");
}

export async function runWorkoutChecks(packageDir) {
  for (const [name, exercise] of [
    ["A logged set persists across a restart", benchPress],
    ["Warm-ups stay visible and only working sets contribute to the count", workingSets],
    ["A week with no entries has a zero count", emptyWeek],
  ]) {
    await withScenario(packageDir, name, exercise);
    console.log(`PASS ${name}`);
  }
}
