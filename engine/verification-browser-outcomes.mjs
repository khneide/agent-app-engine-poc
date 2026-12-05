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
const countWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const rowCount = new RegExp(
  `\\b(${countWords.join("|")}|no|\\d+)\\s+((?:(?!(?:and|or|nor|in|on|per|for|of|by|each|are|is)\\b)[\\w-]+\\s+){0,2})rows?\\b`, "gi",
);
const listingVerb = String.raw`\b(?:shows?|displays?|lists?|renders?|contains?|has|have)`;
const absencePrefix = new RegExp(String.raw`(?:^$|(?:${listingVerb}|\bthere (?:is|are)|\b(?:table|listing) with)(?: exactly)?\s+)$`, "i");
const clauseEnd = String.raw`(?=$|[.!?;]|,? and (?:the|a|an|it|there)\b)`;
const listingLocation = String.raw` (?:on|in) (?:(?:the|this|its) )?(?:browser|page|table|listing)`;
const rowPresence = String.raw` (?:(?:is|are) (?:present|shown|displayed|rendered|listed|visible)|appear|remain)`;
const emptyAlternative = String.raw` or (?:a|the) (?:visible )?(?:message|empty[- ]state)\b`;
const absenceSuffix = new RegExp(`^(?:${listingLocation})?(?:${rowPresence})?(?:${listingLocation})?(?: in total)?(?:${clauseEnd}|${emptyAlternative})`, "i");
const emptyListing = new RegExp(String.raw`(?:^|${listingVerb}\s+(?:(?:an?|the)\s+)?)empty (?:table|listing)${clauseEnd}|\b(?:table|listing) (?:is|remains|stays) empty${clauseEnd}`, "i");
const emptySetup = /\bempty (?:browser )?(?:listing|view|table)\b|\b(?:without|no) (?:any )?(?:saved |stored )?(?:records|entries|items)\b/i;
const dataRowModifiers = /^(?:(?:table|body|data|record|saved|stored|visible)\s+)*$/i;
const uncertainPresence = /\b(?:no|not|never|neither|without|if|unless|whether|(?:message|label|text) (?:that|saying|reads?|states?|reports?|indicates?))\b/i;
const inexactCount = /\b(?:not|never|at least|at most|up to|(?:no |not )?(?:more|less|fewer) than|between .+ and)(?: exactly)?\s*$/i;
const freeColumns = /\b(?:additional|extra|other|unrelated) (?:visible )?(?:table )?columns?\s+(?:are (?:allowed|permitted|optional)|(?:may|can) (?:be (?:present|included|shown)|appear))\b|\b(?:may|can)\s+(?:also\s+)?(?:include|show|have|display)\s+(?:additional|extra|other|unrelated) (?:visible )?(?:table )?columns?\b/i;
const namedHeaders = /\b(?:column(?: header)?s|headers) (?:named|labeled|labelled)\s+(`[^`\n]+`(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)`[^`\n]+`)*)/i;

const namedRow = /\brow (?:containing|for) `([^`\n]+)`/i;
const namedTable = /\b(?:in|of) (?:the )?`([^`\n]+)` table\b/i;
const controlText = /\b(button|link) (?:with|shows?|displays?|renders?) (?:the )?visible (?:text|label) `([^`\n]+)`/i;
const imageBackground = /\b(?:visible )?image named `([^`\n]+)` with (?:the )?(?:computed )?`?background-color`? `?(#[\da-f]{6}|#[\da-f]{3})(?![\w-])/i;

function scopedRow(clause) {
  const [, text] = namedRow.exec(clause) ?? [];
  const [, table] = namedTable.exec(clause) ?? [];
  return text && { text, ...(table && { table }) };
}

function requiredRow(row) {
  return row ? ` in the row containing ${JSON.stringify(row.text)}${row.table
    ? ` in the ${JSON.stringify(row.table)} table` : ""}` : "";
}

function checksRow(step, row) {
  return !row || (step.row?.text === row.text && (!row.table || step.row.table === row.table));
}

function checkControlText(clause) {
  const match = controlText.exec(clause);
  if (!match || uncertainPresence.test(clause.slice(0, match.index))) return;
  const [, matchedRole, expected] = match;
  const role = matchedRole.toLowerCase();
  const row = scopedRow(clause);
  return {
    description: `use assert-text to check that the ${role} has visible text equal to ${JSON.stringify(expected)}${requiredRow(row)}`,
    covered: steps => steps.some(step => step.action === "assert-text" && step.role === role
      && step.comparison === "equals" && step.expected === expected && checksRow(step, row)),
  };
}

function checkImageBackground(clause) {
  const match = imageBackground.exec(clause);
  if (!match || uncertainPresence.test(clause.slice(0, match.index))) return;
  const [, name, hex] = match;
  const expected = rgbColor(hex);
  const row = scopedRow(clause);
  return {
    description: `use assert-color with target role img and name ${JSON.stringify(name)} to check computed background-color ${expected}${requiredRow(row)}`,
    covered: steps => steps.some(step => step.action === "assert-color" && step.property === "background-color"
      && step.target?.role === "img" && step.target.name === name && rgbColor(step.expected) === expected
      && checksRow(step, row)),
  };
}

function checkColors(clauses, property) {
  const colors = [...new Set(clauses.flatMap(line => [...line.matchAll(literalColor)].map(match => rgbColor(match[0]))))];
  const targets = clauses.some(line => /\bboth\b/i.test(line)) ? 2 : 1;
  return {
    description: colors.length
      ? `use assert-color to check ${property} values ${colors.join(", ")} on the specified text`
      : `use assert-color to check the computed ${property} on the specified text`,
    covered(steps) {
      const checks = steps.filter(step => step.action === "assert-color" && step.text && (step.property ?? "color") === property);
      const matching = checks.filter(step => !colors.length || colors.includes(rgbColor(step.expected)));
      const matchingTargets = matching.map(step => JSON.stringify([step.text, step.row]));
      return new Set(matchingTargets).size >= Math.max(targets, colors.length)
        && colors.every(color => matching.some(step => rgbColor(step.expected) === color));
    },
  };
}

function countRows(word) {
  const index = countWords.indexOf(word);
  return word === "no" ? 0 : index >= 0 ? index : Number(word);
}

function rowCounts(outcome, setup, name) {
  const counts = new Set();
  const expectsEmptyListing = emptySetup.test(`${name}\n${setup}`);
  for (const line of outcome.split("\n")) {
    const clause = line.replace(/^\s*-\s+\*\*\w+\*\*\s+/, "")
      .replace(/`[^`]*`|"[^"]*"|“[^”]*”/g, '""').trim();
    const empty = emptyListing.exec(clause);
    if (empty && !uncertainPresence.test(clause.slice(0, empty.index))) counts.add(0);
    for (const match of clause.matchAll(rowCount)) {
      const [phrase, word, modifiers] = match;
      const before = clause.slice(0, match.index);
      if (inexactCount.test(before)) continue;
      const count = countRows(word.toLowerCase());
      if (count === 0) {
        const after = clause.slice(match.index + phrase.length);
        // A negated row predicate can constrain its contents without emptying the listing.
        if (!absencePrefix.test(before) || uncertainPresence.test(before) || !absenceSuffix.test(after)) continue;
        // An application-specific modifier can name a subset of a populated listing.
        if (!dataRowModifiers.test(modifiers) && !expectsEmptyListing) continue;
      }
      counts.add(count);
    }
  }
  return counts;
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
  const colorClauses = [];
  for (const line of outcome.split("\n")) {
    const label = checkControlText(line);
    if (label) required.push(label);
    const image = checkImageBackground(line);
    if (image) required.push(image);
    else if (renderedColor.test(line) || (/\bcolou?rs?\b/i.test(line) && line.match(literalColor))) colorClauses.push(line);
  }
  const byProperty = Object.groupBy(colorClauses, line => /\bbackground\b/i.test(line) ? "background-color" : "color");
  for (const [property, clauses] of Object.entries(byProperty)) {
    required.push(checkColors(clauses, property));
  }
  const counts = rowCounts(outcome, setup, scenario.name);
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
