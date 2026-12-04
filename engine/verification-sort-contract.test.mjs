import assert from "node:assert/strict";
import test from "node:test";
import { sortClarification } from "./verification-sort-contract.mjs";

function review(requirementText, outcome, {
  given = "saved records `Alpha` and `Zulu`",
  when = "the user opens the page",
} = {}) {
  const body = `- **GIVEN** ${given}\n- **WHEN** ${when}\n- **THEN** ${outcome}`;
  return sortClarification([{ name: "Display order", requirementText, body }]);
}

test("explicit ascending and descending directions govern ordered name examples", () => {
  const ascending = "Rows SHALL be sorted by name in ascending order.";
  const descending = "Rows SHALL appear in descending alphabetical order by name.";
  const reverse = "The page SHALL order rows reverse-alphabetically by name.";
  const za = "The page SHALL sort rows by name Z to A.";
  const alphaFirst = 'rows appear in this order: "Alpha", then "Zulu"';
  const zuluFirst = 'rows appear ordered `Zulu`, and `Alpha`';

  assert.equal(review(ascending, alphaFirst), undefined);
  assert.match(review(ascending, zuluFirst)?.question, /ascending alphabetical order by name.*"Zulu" before "Alpha"/);
  for (const rule of [descending, reverse, za]) {
    assert.equal(review(rule, zuluFirst), undefined, rule);
    assert.match(review(rule, alphaFirst)?.question, /descending alphabetical order by name.*"Alpha" before "Zulu"/, rule);
  }
});

test("case-insensitive sorts compare folded letters and allow equal case variants", () => {
  const requirement = "The results SHALL be ordered alphabetically by part name, case-insensitively.";
  assert.match(review(requirement, '`items` is ordered `zinc`, `Apple`')?.question, /ignoring case.*"zinc" before "Apple"/);
  assert.equal(review(requirement, '`items` is ordered `Apple`, `zinc`'), undefined);
  assert.equal(review(requirement, '`items` is ordered `Zinc`, `zinc`'), undefined);
  assert.equal(review(requirement.replace(", case-insensitively", ""), '`items` is ordered `zinc`, `Apple`'), undefined);
});

test("only named records within an identified group inherit its alphabetical tie-breaker", () => {
  const requirement = "By department groups rows by team in hierarchy order, ties within each team breaking alphabetically by title.";
  const when = "the user selects `By department`";
  const outcome = "rows appear ordered `Zulu`, `Bravo`, and `Alpha`";
  assert.equal(review(requirement, outcome, { when, given: "`Zulu` (Red), `Bravo` (Green), and `Alpha` (Blue)" }), undefined);
  assert.match(review(requirement, outcome, { when, given: "`Zulu` (Red), `Bravo` (Green), and `Alpha` (Red)" })?.question,
    /within each team.*"Zulu" before "Alpha"/);
  assert.equal(review(requirement, outcome, { when }), undefined);
  assert.equal(review(requirement, outcome, { when, given: "`Zulu` (Red), `Zulu` (Green), `Alpha` (Red)" }), undefined);
});

test("named alternative sorts, custom collation, and other outcomes stay eligible for planning", () => {
  const requirement = "The page SHALL list rows alphabetically by name.";
  const outcome = "rows appear ordered `Zulu`, `Alpha`";
  assert.equal(review(requirement, outcome, { when: "the user selects sort by priority" }), undefined);
  assert.equal(review(requirement, outcome, { when: "the user clicks Sort by priority" }), undefined);
  assert.equal(review(requirement + " The app uses a custom collation.", outcome), undefined);
  assert.equal(review(requirement.replace("name.", "name with archived rows last."), outcome), undefined);
  assert.equal(review(requirement.replace("SHALL", "SHALL NOT"), outcome), undefined);
  assert.equal(review(requirement.replace("rows", "rows with equal priority"), outcome), undefined);
  assert.equal(review(requirement.replace("by name", "by last name"), 'rows ordered "Zulu Bronze", "Alpha Silver"'), undefined);
  assert.equal(review("By name (default) lists rows alphabetically by name. By priority orders rows by stock count.", outcome,
    { when: "the user opens the page and chooses Priority" }), undefined);
  assert.equal(review(requirement, "`Zulu` is listed before `Alpha` in the list of saved filters"), undefined);
  assert.equal(review(requirement, "`Save` appears above `Cancel`"), undefined);
  assert.equal(review(requirement, "the order of entry is `Zulu`, `Alpha`"), undefined);
  assert.equal(review(requirement, "the help shows the following example\n````\n- **THEN** " + outcome + "\n````"), undefined);
  assert.equal(review("The page SHALL explain other sort conventions.\n```\n" + requirement + "\n```", outcome), undefined);
});
