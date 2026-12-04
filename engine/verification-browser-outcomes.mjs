export const hexColor = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

export function rgbColor(hex) {
  const digits = hex.slice(1);
  const channels = digits.length === 3 ? [...digits].map(digit => digit.repeat(2)) : digits.match(/../g);
  return `rgb(${channels.map(channel => Number.parseInt(channel, 16)).join(", ")})`;
}

const browser = /\b(?:browser|page|screen|ui|table|click)\b/i;
const literalColor = /#(?:[\da-f]{6}|[\da-f]{3})\b/gi;
const renderedColor = /\b(?:computed|rendered|text|foreground|background) colou?r\b|\b(?:render\w*|display\w*|appears?)\b[^\n]*\bin\s+[^\n]*?(?:\bcolou?rs?\b|`?#)/i;
const rowOrder = /\b(?:ordered|sorted|alphabetical(?:ly)?|ascending|descending|in (?:the )?(?:specified )?order)\b/i;
const rowPairing = /\b(?:in|on) the same row\b|\b(?:each|every|corresponding) row\b[^\n]*\b(?:also|both|alongside|beside|next to|together|and)\b/i;
const countWords = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const rowCount = new RegExp(
  `\\b(${countWords.join("|")}|zero|\\d+)\\s+(?:(?!(?:in|on|per|for|of|by|each|are|is)\\b)[\\w-]+\\s+){0,2}rows?\\b`, "gi",
);
const freeColumns = /\b(?:additional|extra|other|unrelated) (?:visible )?(?:table )?columns?\s+(?:are (?:allowed|permitted|optional)|(?:may|can) (?:be (?:present|included|shown)|appear))\b|\b(?:may|can)\s+(?:also\s+)?(?:include|show|have|display)\s+(?:additional|extra|other|unrelated) (?:visible )?(?:table )?columns?\b/i;
const namedHeaders = /\b(?:column(?: header)?s|headers) (?:named|labeled|labelled)\s+(`[^`\n]+`(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)`[^`\n]+`)*)/i;

function checkColors(clauses, property) {
  const colors = [...new Set(clauses.flatMap(line => [...line.matchAll(literalColor)].map(match => rgbColor(match[0]))))];
  const targets = clauses.some(line => /\bboth\b/i.test(line)) ? 2 : 1;
  return {
    description: colors.length
      ? `use assert-color to check ${property} values ${colors.join(", ")} on the specified text`
      : `use assert-color to check the computed ${property} on the specified text`,
    covered(steps) {
      const checks = steps.filter(step => step.action === "assert-color" && (step.property ?? "color") === property);
      const matching = checks.filter(step => !colors.length || colors.includes(rgbColor(step.expected)));
      const matchingTargets = matching.map(step => JSON.stringify([step.text, step.row]));
      return new Set(matchingTargets).size >= Math.max(targets, colors.length)
        && colors.every(color => matching.some(step => rgbColor(step.expected) === color));
    },
  };
}

function countRows(word) {
  const index = countWords.indexOf(word);
  return word === "zero" ? 0 : index >= 0 ? index : Number(word);
}

export function scopedTableOutcome(scenario) {
  const [, outcome] = scenario.body.split(/^\s*-\s+\*\*THEN\*\*\s+/im, 2);
  if (!outcome || !/\b(?:rows?|table|columns?|listing)\b/i.test(outcome)) return;
  const contract = [outcome, scenario.requirementText].join("\n");
  if (!freeColumns.test(contract)) return;
  const headers = namedHeaders.exec(contract)?.[1] ?? "";
  const columns = [...headers.matchAll(/`([^`]+)`/g)].map(([, label]) => label);
  return {
    description: columns.length ? `use assert-table columns ${JSON.stringify(columns)} to select the specified headers`
      : "use assert-table with cellComparison contains to check the required values within each ordered row",
    covered(steps) {
      const populated = steps.filter(step => step.action === "assert-table" && step.rows.some(row => row.length));
      // An empty-listing scenario has no cell contents to scope.
      if (!populated.length) return steps.some(step => step.action === "assert-table" && step.rows.length === 0)
        && /\b(?:empty|zero|no)\b/i.test(outcome);
      return populated.every(step => columns.length ? step.columns?.length === columns.length
        && columns.every(column => step.columns.includes(column)) : step.cellComparison === "contains");
    },
  };
}

// Detect explicit, checkable browser outcomes. Interpretation of arbitrary
// scenario prose and selection of the test data still belong to the planner.
export function browserOutcomes(scenario) {
  const [setup, outcome] = scenario.body.split(/^\s*-\s+\*\*THEN\*\*\s+/im, 2);
  if (!outcome || !browser.test([scenario.requirement, setup.split(/\*\*WHEN\*\*/i).at(-1), outcome].join("\n"))) return [];
  const required = [];
  const colorClauses = outcome.split("\n").filter(line => renderedColor.test(line)
    || (/\bcolou?rs?\b/i.test(line) && line.match(literalColor)));
  const byProperty = Object.groupBy(colorClauses, line => /\bbackground\b/i.test(line) ? "background-color" : "color");
  for (const [property, clauses] of Object.entries(byProperty)) {
    required.push(checkColors(clauses, property));
  }
  const counts = new Set([...outcome.matchAll(rowCount)].map(match => countRows(match[1].toLowerCase())));
  if (/\bempty (?:listing|table)\b/i.test(outcome)) counts.add(0);
  const ordered = /\b(?:rows?|table|listing)\b/i.test(outcome) && rowOrder.test(outcome);
  const paired = rowPairing.test(outcome);
  if (counts.size || ordered || paired) {
    const facts = [
      ...[...counts].map(count => `exactly ${count} data rows`),
      ordered && "the specified row order",
      paired && "the associated values together in each row",
    ].filter(Boolean);
    required.push({
      description: `use assert-table to check ${facts.join(" and ")}`,
      covered(steps) {
        const tables = steps.filter(step => step.action === "assert-table");
        const exact = tables.filter(step => step.comparison === "equals");
        return [...counts].every(count => exact.some(step => step.rows.length === count))
          && (!(ordered || paired) || (ordered ? exact : tables).some(step =>
            step.rows.length >= (ordered && !(counts.size === 1 && counts.has(1)) ? 2 : 1)
            && (!paired || step.rows.every(row => row.length >= 2))));
      },
    });
  }
  return required;
}
