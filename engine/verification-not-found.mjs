import { isDeepStrictEqual } from "node:util";

const notFound = /\bnot[-_ ]found\b/i;
const notFoundCode = /^not[-_ ]?found$/i;
const requirementClause = /[^.;\n]*\bnot[-_ ]found\b[^.;\n]*/gi;

function declaredRepresentation(text) {
  const flag = /\bisError`?\s*(?:[:=]\s*|(?:set to|is|equals|equal to)\s+)?`?(true|false)\b/i.exec(text)?.[1]?.toLowerCase();
  const error = /\b(?:MCP )?tool[- ]error\b/i.test(text);
  const result = /\b(?:successful structured|structured) (?:MCP )?(?:result|response|payload)\b/i.test(text);
  if (error && result && /\b(?:either|or)\b/i.test(text)) return "either";
  if (flag === "true" || error) return "tool-error";
  if (flag === "false" || result) return "structured-result";
}

function declaredPayload(text, representation) {
  for (const [, literal] of text.matchAll(/\b(?:as|payload|returns?|result|response)\s+(?:is\s+)?`(\{[^`\n]*\}|\[[^`\n]*\])`/gi)) {
    try {
      return JSON.parse(literal);
    } catch {
      // Only a literal JSON payload commits the entire result.
    }
  }
  if (representation === "tool-error") {
    return /\b(?:message|text)\s+(?:(?:is|equal to|exactly)\s+)?`([^`\n]+)`/i.exec(text)?.[1];
  }
}

export function notFoundOutcome(scenario) {
  const [setup, outcome] = scenario.body.split(/^\s*-\s+\*\*THEN\*\*\s+/im, 2);
  if (!outcome || !notFound.test(outcome)
      || !/\b(?:unknown|missing|non[- ]?existent)\s+(?:\w+\s+)?(?:id|identifier|key)\b|\bno\s+\w+\s+with\s+(?:the\s+)?(?:id|identifier|key)\b/i
        .test(`${scenario.name}\n${setup}`)) return;
  const when = setup.split(/\*\*WHEN\*\*/i).at(-1);
  if (!/\b(?:MCP|agent|tool|call(?:s|ed|ing)?)\b/i.test(when)) return;
  const operation = /\b(?:calls?|invokes?|runs?)\s+(?:the\s+)?`?(\w+)`?\s+(?:with|using|for|without)\b/i.exec(when)?.[1]
    ?? /\b(?:calls?|invokes?|runs?)\s+(?:the\s+)?`([\w.-]+)(?:\([^)]*\))?`/i.exec(when)?.[1];
  const id = /\b(?:id|identifier|key)\s+`([^`]+)`/i.exec(when)?.[1]
    ?? /\b(?:id|identifier|key)\s+`([^`]+)`/i.exec(setup)?.[1];
  const outcomeClauses = outcome.split("\n").filter(line => notFound.test(line) || declaredRepresentation(line)).join("\n");
  const requirementClauses = Array.from((scenario.requirementText ?? "").matchAll(requirementClause),
    ([clause]) => clause).join("\n");
  const declarations = [outcomeClauses, requirementClauses].join("\n");
  const explicit = declaredRepresentation(outcomeClauses) ?? declaredRepresentation(requirementClauses);
  const expected = explicit === "either" ? undefined : declaredPayload(declarations, explicit);
  const representation = explicit ?? (expected === undefined ? "either" : "structured-result");
  return {
    description: `use expectNotFound on ${operation ?? "the MCP call"} for the unknown identifier`
      + (representation === "either" ? " with representation either"
        : ` with representation ${representation}${expected === undefined ? "" : ` and expected ${JSON.stringify(expected)}`}`),
    covered(steps) {
      return steps.some(step => {
        const check = step.expectNotFound;
        return step.action === "call" && check && (!operation || step.operation === operation)
          && (id === undefined || step.arguments[check.argument] === id)
          && check.representation === representation && isDeepStrictEqual(check.expected, expected);
      });
    },
  };
}

function identifiesTarget(detail, id) {
  const named = /\b(?:id|identifier|key)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([\w-]+))/i.exec(detail);
  if (named) return named.slice(1).find(part => part !== undefined) === String(id);
  const quoted = [...detail.matchAll(/(["'`])(.+?)\1/g)];
  if (quoted.length) return quoted.length === 1 && quoted[0][2] === String(id);
  return typeof id === "string" && detail.split(/[^\w.-]+/).includes(id);
}

function notFoundMessage(value, id) {
  if (typeof value !== "string") return false;
  const message = value.trim().replace(/^error:\s*/i, "");
  if (/^not[-_ ]found[.!]?$/i.test(message)) return true;
  const detail = /^not[-_ ]found:\s*(.+)$/i.exec(message)?.[1]
    ?? /^(.+?) (?:was )?(?:not[-_ ]found|does not exist)[.!]?$/i.exec(message)?.[1];
  if (!detail || /\b(?:tool|method|route|endpoint|table|database|collection|file|configuration|permission)\b/i.test(detail)) {
    return false;
  }
  return /^(?:record|item|resource|entry|object|id|identifier|key)$/i.test(detail) || identifiesTarget(detail, id);
}

function structuredNotFound(value, id, argument, tool) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const identifiers = [...new Set([argument, "id"])].filter(key => Object.hasOwn(value, key));
  if (identifiers.some(key => !isDeepStrictEqual(value[key], id))
      || value.deleted === true || value.found === true || value.success === true) return false;
  if ([value.code, value.status, value.error, value.error?.code].some(code => typeof code === "string" && notFoundCode.test(code))) {
    return true;
  }
  // A documented negative acknowledgement must explicitly name the target.
  // A bare false, or one supplied alongside another reason, is ambiguous.
  return value.deleted === false && identifiers.length > 0 && notFound.test(tool.description ?? "")
    && Object.keys(value).every(key => identifiers.includes(key) || key === "deleted");
}

export function observeNotFound(check, args, response, operation) {
  const representation = response.isError ? "tool-error" : "structured-result";
  const [single] = response.content;
  const payload = response.structuredContent
    ?? (response.content.length === 1 && single.type === "text" ? single.text : response.content);
  const expected = {
    outcome: "not-found", representation: check.representation,
    ...(check.expected !== undefined && { payload: check.expected }),
  };
  const id = args[check.argument];
  const matchingRepresentation = check.representation === "either" || check.representation === representation;
  const semantic = check.expected !== undefined
    ? isDeepStrictEqual(payload, check.expected) && (response.isError || response.structuredContent !== undefined)
    : structuredNotFound(response.structuredContent, id, check.argument, operation)
      || (response.isError && response.structuredContent === undefined && notFoundMessage(payload, id));
  return { expected, observed: { representation, payload }, matched: matchingRepresentation && semantic };
}
