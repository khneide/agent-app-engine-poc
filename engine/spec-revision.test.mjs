import assert from "node:assert/strict";
import test from "node:test";
import { appendSpecRequirements } from "./spec-revision.mjs";
import { validateSubmissionBytes } from "./validate.mjs";

test("additive composition leaves Purpose and trailing sections intact and accepts fenced examples", async () => {
  const base = `# List specification

## Purpose

Review the personal list and find items saved in earlier sessions.

## Requirements

### Requirement: List saved items
The app SHALL list all saved items.

#### Scenario: An empty list returns zero items
- **WHEN** the user opens the empty list
- **THEN** the list is \`{"items":[]}\`

`;
  const notes = "## Notes\n\nThis applies to personal lists.\n";
  const requirements = `### Requirement: View the item count
The app SHALL display the count of saved items.

#### Scenario: The count reflects earlier items
- **GIVEN** the user saved one item under the base revision
- **WHEN** the user opens the updated list
- **THEN** the app shows 1

An example of a Markdown item name is

~~~markdown
## Example heading in an item name
~~~
`;
  const result = appendSpecRequirements(Buffer.from(base + notes), { requirements });
  assert.deepEqual(result, Buffer.from(`${base}${requirements}\n${notes}`));
  const validation = await validateSubmissionBytes(result);
  assert.equal(validation.valid, true, JSON.stringify(validation.diagnostics));
});
