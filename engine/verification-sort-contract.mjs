const nameField = String.raw`(?:[a-z][\w-]* ){0,3}(?:name|title)`;
const alphabetic = String.raw`(?:(?:reverse|ascending|descending)[ -])?alphabetic(?:ally|al order)`;
const explicitDirection = String.raw`(?:ascending|descending|a(?:[-–]| to )z|z(?:[-–]| to )a)`;
const sortByName = new RegExp(String.raw`\b(?:(?<before>${alphabetic}|${explicitDirection}) by (?<alphabeticField>${nameField})|(?:sort|order)(?:s|ed|ing)? (?:rows? |records? |items? |entries? )?by (?<sortField>${nameField})(?: in)?[ ,]+(?<after>${alphabetic}|${explicitDirection}))\b`, "i");
const groupSort = /\bgroups? (?:rows|records|items|entries) by (?:the )?(?<group>[a-z][\w-]*(?: [a-z][\w-]*){0,2}?)\b.*?\bties within (?:a |each |the same )?\k<group>\s+(?<order>.+)/i;
const sortMode = /^by (?<mode>[a-z][\w-]*)\b/i;
const particularName = /\b(?:first|last|family|given|middle|normalized) name$/i;
const customOrder = /\b(?:collation|locale|natural (?:alphabetical order|order|sort(?:ing)?)|custom (?:order|sort)|manual (?:order|sort)|user-defined (?:order|sort)|except|unless|ignor(?:e|es|ing) (?:leading )?articles)\b/i;
const nextDirection = new RegExp(String.raw`^(?:[ ,]+(?:in )?|\s*\()(${explicitDirection})\b`, "i");
const literal = '(?:`[^`\\r\\n]+`|"[^"\\r\\n]+"|“[^”\\r\\n]+”)';
const orderedValues = new RegExp(
  String.raw`^(?:(?:the )?(?:page|browser|listing|table) (?:shows|displays|lists|renders) (?:\w+ )?(?:data )?rows|(?:the )?(?:data )?(?:rows|records|items|entries|listing)|\`[a-z]\w*\`)(?: (?:are|is|appear))? (?:ordered|sorted|in (?:(?:this|the following) )?order)\s*:?\s*(?<names>${literal}(?:(?:, *(?:(?:and|then) )?| (?:and|then) )${literal})+)[.!]?$`, "i");
const listLiteral = new RegExp(literal, "g");
const relativeValues = new RegExp(String.raw`^${literal} (?:appears?|is (?:listed|shown)) (?:above|before) ${literal}[.!]?$`, "i");
const groupedValue = new RegExp(String.raw`(?<name>${literal})\s+\((?<group>[a-z][a-z -]*)\)`, "gi");
const isPlainName = /^[a-z][a-z '-]*$/i;
const isLetter = /^[a-z]$/i;

function sortRule(clause) {
  const { mode } = sortMode.exec(clause)?.groups ?? {};
  const group = groupSort.exec(clause)?.groups;
  // A rule describing groups only applies to the explicitly named tie-breaker.
  if (!group && /\b(?:groups?|grouped)\b/i.test(clause)) return;
  const order = group?.order ?? clause;
  const match = sortByName.exec(order);
  if (!match || /\b(?:not|never)\b/i.test(clause.slice(0, clause.indexOf(order) + match.index))) return;
  if (!group && (/\b(?:ties?|same|equal)\b/i.test(clause.slice(0, match.index)) || /\b(?:first|last)\b/i.test(clause))) return;
  const { before, after, alphabeticField, sortField } = match.groups;
  const field = alphabeticField ?? sortField;
  if (particularName.test(field)) return;
  const direction = nextDirection.exec(order.slice(match.index + match[0].length))?.[1] ?? before ?? after;
  const descending = /^(?:descending|reverse|z(?:[-–]| to )a)/i.test(direction);
  const directionLabel = descending ? "descending alphabetical order" : "ascending alphabetical order";
  const insensitive = /\bcase[- ]insensitiv(?:e|ely)\b/i.test(order);
  return {
    field: field.toLowerCase(),
    mode: mode?.toLowerCase(),
    default: /\bdefault\b/i.test(clause),
    group: group?.group,
    insensitive,
    descending,
    description: `${directionLabel} by ${field}${group ? ` within each ${group.group}` : ""}${insensitive ? ", ignoring case" : ""}`,
  };
}

function* proseLines(markdown) {
  let fence;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
    } else if (marker) {
      fence = marker[1];
    } else {
      yield line;
    }
  }
}

function scenarioSteps(body) {
  const result = { given: [], when: [], then: [] };
  let section;
  for (const line of proseLines(body)) {
    const step = /^\s*-\s+\*\*(GIVEN|WHEN|THEN|AND)\*\*\s+(.+)$/i.exec(line);
    if (!step) continue;
    if (step[1].toUpperCase() !== "AND") section = step[1].toLowerCase();
    if (section) result[section].push(step[2].trim());
  }
  return result;
}

function applicableRule(rules, when) {
  const selection = /\b(?:sort(?:s|ing)? (?:rows |records |items |entries )?|(?:selects?|chooses?|switches to) (?:the )?[`"“]?(?:sort )?)by (?<mode>[a-z][\w-]*)\b/i.exec(when);
  const mode = selection?.groups.mode.toLowerCase();
  const unscoped = rules.filter(rule => !rule.mode);
  const changesMode = /\b(?:selects?|chooses?|switches to|changes|toggles)\b/i.test(when);
  const openedListing = !changesMode && /\bopens? (?:the )?(?:[a-z]+ ){0,3}(?:page|table|listing)\b/i.test(when);
  const matching = mode ? rules.filter(rule => mode === (rule.mode ?? rule.field))
    : openedListing && rules.some(rule => rule.default) ? rules.filter(rule => rule.default) : unscoped;
  if (matching.length === 1) return matching[0];
}

function namedGroups(given) {
  const groups = new Map();
  for (const { groups: { name, group } } of given.matchAll(groupedValue)) {
    const value = name.slice(1, -1);
    // A repeated name in different groups cannot identify the row unambiguously.
    groups.set(value, groups.has(value) && groups.get(value) !== group ? undefined : group);
  }
  return groups;
}

function literalValues(text) {
  return [...text.matchAll(listLiteral)].map(([quoted]) => quoted.slice(1, -1));
}

function orderedNames(outcome, given) {
  const list = orderedValues.exec(outcome)?.groups.names;
  if (list) return literalValues(list);
  if (!relativeValues.test(outcome)) return [];
  const pair = literalValues(outcome);
  const setupNames = literalValues(given);
  return pair.every(value => setupNames.includes(value)) ? pair : [];
}

function reversedBy(rule, first, second) {
  if (!isPlainName.test(first) || !isPlainName.test(second)) return false;
  if (rule.insensitive) [first, second] = [first.toLowerCase(), second.toLowerCase()];
  // Only a differing pair of ASCII letters establishes an order without
  // assuming how the app collates spaces, punctuation, or differing cases.
  for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
    const a = first[index];
    const b = second[index];
    if (a === b) continue;
    if (!isLetter.test(a) || !isLetter.test(b) || (a === a.toLowerCase()) !== (b === b.toLowerCase())) return false;
    return rule.descending ? a < b : a > b;
  }
  return false;
}

export function sortClarification(scenarios) {
  for (const { name, requirementText, body } of scenarios) {
    const requirement = [...proseLines(requirementText)].join(" ");
    if (customOrder.test(requirement)) continue;
    const rules = requirement.split(/[.!?](?:\s|$)|;/).map(clause => sortRule(clause.trim())).filter(Boolean);
    if (!rules.length) continue;
    const steps = scenarioSteps(body);
    const when = steps.when.join(" ");
    const given = steps.given.join(" ");
    if (customOrder.test(when)) continue;
    const rule = applicableRule(rules, when);
    if (!rule) continue;
    const groups = rule.group ? namedGroups(given) : undefined;
    for (const outcome of steps.then) {
      const previousNames = new Map();
      for (const value of orderedNames(outcome, given)) {
        const group = rule.group ? groups.get(value) : "";
        if (group === undefined) continue;
        const previous = previousNames.get(group);
        if (previous && reversedBy(rule, previous, value)) {
          return {
            status: "needs-clarification",
            scenario: name,
            question: `The requirement calls for ${rule.description}. The scenario places "${previous}" before "${value}". Should "${value}" come first under that rule, or should the requirement specify the example's ordering?`,
          };
        }
        previousNames.set(group, value);
      }
    }
  }
}
