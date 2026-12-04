import { isDeepStrictEqual } from "node:util";

const numberWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const number = `(${numberWords.join("|")}|\\d+)`;
const exactCount = new RegExp("\\b(?:exactly|only)\\s+" + number + "\\s+(?:`[^`]+`\\s+)?([\\w-]+)(?:\\s+([\\w-]+))?", "gi");
const record = /^(?:records?|items?|entries|entry|results?|matches|rows?)$/i;
const deletion = /\b(?:delet(?:e|es|ed|ing|ion)\w*|remov(?:e|es|ed|ing|al)\w*)\b/i;
const confirmation = /\bconfirm(?:s|ed|ing|ation)?\b/i;
const browser = /\b(?:browser|page|ui|clicks?|row|button)\b/i;
const stableId = /\b(?:by|with|stable|distinct|unique|record) (?:its |the |that |a |an )?(?:stable )?(?:record )?ids?\b/i;
const unchanged = /\b(?:deletes? nothing|no (?:records?|rows?) (?:is |are )?(?:deleted|removed)|every existing (?:record|row) remains|(?:existing|all) (?:records?|rows?) (?:remains?|stays?) (?:intact|unchanged))\b/i;
const preservingOthers = /\b(?:other|remaining|unselected) (?:records?|rows?)\b|\breturns only\b/i;
const exactlyOneRemoval = /\b(?:exactly one|single) (?:\w+ )?(?:record|row)\b|\b(?:the|that) (?:selected |targeted )?row disappears\b/i;

const read = step => step?.action === "call" && step.effect === "read" && !step.expectError && !step.expectNotFound;
const snapshot = step => step?.action === "snapshot-table";
const write = step => step?.action === "call" && step.effect === "write";

export function sameCollectionSource(before, after) {
  if (snapshot(before) && snapshot(after)) {
    return before.name === after.name && before.sourcePath === after.sourcePath;
  }
  return read(before) && read(after) && before.operation === after.operation
    && (before.endpoint ?? "/mcp") === (after.endpoint ?? "/mcp")
    && isDeepStrictEqual(before.arguments, after.arguments)
    && isDeepStrictEqual(before.fromResults ?? [], after.fromResults ?? []);
}

function listedOperation(text) {
  return /`([a-z_][\w.-]*)(?:\([^)`]*\))?`\s+(?:still\s+|no longer\s+)?returns?\b/i.exec(text)?.[1];
}

function collectionCounts(step, before) {
  if (step.action === "assert-table" && step.comparison === "equals") {
    return [{ count: step.rows.length, source: { action: "snapshot-table" }, path: [] }];
  }
  if (snapshot(step) && step.expectedCount !== undefined) {
    return [{ count: step.expectedCount, source: step, path: [] }];
  }
  if (step.action !== "assert-count" && (step.action !== "assert-result" || step.comparison !== "equals")) return [];
  const source = step.result ? before.find(item => item.saveAs === step.result)
    : before.findLast(item => item.action === "call" || item.action === "restart");
  if (step.action === "assert-count") return [{ count: step.expected, source, path: step.path ?? [] }];
  const paths = [];
  function arrays(value, path) {
    if (Array.isArray(value)) paths.push({ count: value.length, source, path });
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) arrays(child, [...path, key]);
    }
  }
  arrays(step.expected, step.path ?? []);
  return paths;
}

function countOutcome(count, { surface, operation, field, postRemoval }) {
  const target = surface === "browser" ? "visible collection" : operation ? `collection returned by ${operation}` : "returned collection";
  return {
    description: `verify exactly ${count} ${count === 1 ? "entry" : "entries"} in the ${target}${postRemoval ? " after deletion" : ""} with an exact array count or complete equality`,
    covered(steps) {
      const compares = postRemoval ? steps.filter(step => step.action === "assert-collection-change" && step.removed === 1) : [];
      return steps.some((step, index) => collectionCounts(step, steps.slice(0, index)).some(({ count: size, source, path }) =>
        size === count && (surface === "browser" ? snapshot(source) : read(source) && (!operation || source.operation === operation))
        && (!field || path.at(-1) === field)
        && (!postRemoval || compares.some(change => source.saveAs === change.after && isDeepStrictEqual(path, change.path ?? [])))));
    },
  };
}

function changes(steps, baseSteps = []) {
  const observed = new Map(baseSteps.filter(step => step.saveAs).map(step => [step.saveAs, { step, index: -1 }]));
  const result = [];
  for (const [index, step] of steps.entries()) {
    if (step.saveAs) observed.set(step.saveAs, { step, index });
    if (step.action === "assert-collection-change") {
      result.push({ step, index, before: observed.get(step.before), after: observed.get(step.after),
        target: observed.get(step.target?.result) });
    }
  }
  return result;
}

function boundTarget(step, target) {
  return target && step.fromResults?.some(source =>
    source.result === target.result && isDeepStrictEqual(source.path, target.path));
}

function preservesOthers(step, steps) {
  if (step.minRemaining > 0) return true;
  const afterIndex = steps.findIndex(item => item.saveAs === step.after);
  return steps.some((item, index) => index >= afterIndex
    && collectionCounts(item, steps.slice(0, index)).some(observed =>
      observed.source?.saveAs === step.after && observed.count > 0
      && isDeepStrictEqual(observed.path, step.path ?? [])));
}

function mutationsBetween(steps, before, after) {
  return steps.flatMap((step, index) => index > before && index < after
    && (write(step) || step.action === "click" || (step.action === "respond-confirmation" && step.response === "accept"))
    ? [{ step, index }] : []);
}

function removalOutcome({ removed, byId, preserve, operation, list }) {
  const expectation = removed === 0 ? "every existing record remains unchanged"
    : byId ? "exactly the supplied stable ID is removed and all survivors are unchanged"
      : "exactly one record is removed and all survivors are unchanged";
  return {
    description: `read the collection before and after the attempted write, then use assert-collection-change to verify ${expectation}`,
    covered(steps, baseSteps) {
      return changes(steps, baseSteps).some(({ step, before, after, target }) => {
        if (step.removed !== removed || !read(after.step) || (list && after.step.operation !== list)
          || (preserve && !preservesOthers(step, steps))) return false;
        const mutations = mutationsBetween(steps, before.index, after.index);
        if (mutations.length !== 1) return false;
        const [{ step: action, index }] = mutations;
        return write(action) && (!operation || action.operation === operation)
          && (removed === 0 || (!action.expectError && !action.expectNotFound))
          && (!byId || (step.identity && target && target.index < index && boundTarget(action, step.target)));
      });
    },
  };
}

function browserRemovalOutcome({ removed, preserve, ordered }) {
  return {
    description: `save the visible collection before and after activating the delete control and verify ${removed === 0
      ? "every row remains unchanged" : "exactly one row is removed and all other rows are unchanged"}`,
    covered(steps, baseSteps) {
      return changes(steps, baseSteps).some(({ step, before, after }) => {
        const mutations = mutationsBetween(steps, before.index, after.index);
        return step.removed === removed && snapshot(after.step) && !after.step.path
          && (!preserve || preservesOthers(step, steps)) && (!ordered || step.ordered)
          && mutations.length === 1 && mutations[0].step.action === "click";
      });
    },
  };
}

function confirmationOutcome({ list, ordered, cancelName, acceptName }) {
  return {
    description: `use begin-confirmation and respond-confirmation to check the original state, unchanged state while awaiting confirmation and after dismissal, and exactly one removal after acceptance in the browser${list ? ` and through ${list}` : ""}`,
    covered(steps, baseSteps) {
      const comparisons = changes(steps, baseSteps);
      const confirms = steps.flatMap((step, index) => step.action === "begin-confirmation" ? [{ step, index }] : []);
      return confirms.some(({ step: first, index: begin }) => {
        const dismiss = steps.findIndex((step, index) => index > begin && step.action === "respond-confirmation");
        if (steps[dismiss]?.response !== "dismiss" || (cancelName && steps[dismiss].name !== cancelName)) return false;
        const retry = confirms.find(({ index }) => index > dismiss);
        if (!retry || !isDeepStrictEqual(first, retry.step)) return false;
        const accept = steps.findIndex((step, index) => index > retry.index && step.action === "respond-confirmation");
        if (steps[accept]?.response !== "accept" || (acceptName && steps[accept].name !== acceptName)) return false;
        function verifies(source) {
          return comparisons.some(pending => pending.step.removed === 0 && (!ordered || pending.step.ordered) && source(pending.after.step)
            && pending.before.index < begin && pending.after.index > begin && pending.index < dismiss
            && comparisons.some(cancelled => cancelled.step.removed === 0 && (!ordered || cancelled.step.ordered) && sameBaseline(pending, cancelled)
              && cancelled.after.index > dismiss && cancelled.index < retry.index)
            && comparisons.some(confirmed => confirmed.step.removed === 1 && sameBaseline(pending, confirmed)
              && confirmed.after.index > accept && (!snapshot(confirmed.after.step) || !confirmed.after.step.path)
              && isDeepStrictEqual(mutationsBetween(steps, pending.before.index, confirmed.after.index).map(item => item.index), [accept])));
        }
        return verifies(snapshot) && (!list || verifies(step => read(step) && step.operation === list));
      });
    },
  };
}

function sameBaseline(first, next) {
  return next.step.before === first.step.before && isDeepStrictEqual(first.step.path ?? [], next.step.path ?? [])
    && isDeepStrictEqual(first.step.identity, next.step.identity);
}

// Recognize explicit observations and check that a single execution proves each
// sequence. The planner still chooses scenario inputs and interprets other prose.
export function mutationOutcomes(scenario) {
  const [setup, outcome] = scenario.body.split(/^\s*-\s+\*\*THEN\*\*\s+/im, 2);
  if (!outcome) return [];
  const when = setup.split(/\*\*WHEN\*\*/i).at(-1);
  const contract = scenario.requirementText ?? "";
  const scenarioAction = `${scenario.name}\n${when}`;
  const list = listedOperation(outcome);
  const required = [];
  const noRemoval = unchanged.test(outcome);
  const missingTarget = /\bnot[-_ ]found\b/i.test(outcome);
  const removing = deletion.test(scenarioAction) && (noRemoval || !missingTarget);
  const confirms = removing && !missingTarget && browser.test(scenarioAction)
    && confirmation.test(`${scenarioAction}\n${contract}`);
  const mcp = /\b(?:mcp|agent|tool)\b/i.test(scenarioAction) || Boolean(list)
    || /\b(?:returns?|array)\b/i.test(outcome) && /\bMCP\b/i.test(contract);
  const ordered = /\b(?:order|ordered|sort|sorted)\b/i.test(outcome);
  const browserListing = browser.test(`${scenarioAction}\n${scenario.requirement}\n${outcome}`);
  for (const line of outcome.split("\n")) {
    const inBrowser = browser.test(line);
    const operation = listedOperation(line) ?? (!inBrowser ? list : undefined);
    const field = /`([\w-]+)`\s+array\b/i.exec(line)?.[1];
    const surface = operation || field || (mcp && /\b(?:returns?|array)\b/i.test(line))
      ? "MCP" : browserListing ? "browser" : undefined;
    if (!surface) continue;
    const counts = new Set([...line.matchAll(exactCount)].filter(match =>
      (surface !== "browser" || !/^rows?$/i.test(match[3] ?? match[2]) && !/^rows?$/i.test(match[2]))
      && (record.test(match[2]) || record.test(match[3] ?? "") || Boolean(operation || field)))
      .map(match => numberWords.includes(match[1].toLowerCase()) ? numberWords.indexOf(match[1].toLowerCase()) : Number(match[1])));
    if (/\bempty\s+(?:array|collection)\b/i.test(line) && surface === "MCP") counts.add(0);
    for (const count of counts) {
      const postRemoval = removing && !noRemoval && !confirms && surface === "MCP" && Boolean(operation);
      required.push(countOutcome(count, { surface, operation, field, postRemoval }));
    }
  }
  if (confirms) {
    const controls = `${when}\n${contract}`;
    const cancelName = /\b(?:cancel|dismiss) (?:with|using|by clicking) `([^`]+)`/i.exec(controls)?.[1];
    const acceptName = /\b(?:confirm|accept) (?:with|using|by clicking) `([^`]+)`/i.exec(controls)?.[1];
    required.push(confirmationOutcome({ list, ordered, cancelName, acceptName }));
  } else if (removing && browser.test(scenarioAction) && (noRemoval || exactlyOneRemoval.test(`${scenario.name}\n${outcome}`)
      || preservingOthers.test(outcome))) {
    required.push(browserRemovalOutcome({ removed: noRemoval ? 0 : 1,
      preserve: noRemoval || preservingOthers.test(outcome) || /\btwo\b/i.test(setup), ordered }));
  } else if (removing && (mcp || noRemoval) && (noRemoval || stableId.test(`${scenarioAction}\n${contract}`)
      || exactlyOneRemoval.test(`${scenario.name}\n${outcome}`)
      || preservingOthers.test(outcome))) {
    const operation = /(?:\bcalls?\s+|^\s*)`([a-z_][\w.-]*)(?:\([^)`]*\))?`/i.exec(when)?.[1];
    required.push(removalOutcome({ removed: noRemoval ? 0 : 1,
      byId: !noRemoval && stableId.test(`${scenarioAction}\n${contract}`),
      preserve: noRemoval || preservingOthers.test(`${outcome}\n${contract}`) || /\btwo\b/i.test(setup), operation, list }));
  }
  return required;
}
