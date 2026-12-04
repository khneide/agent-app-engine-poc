import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { validateSubmissionBytes } from "./validate.mjs";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));

async function checkRejection(t, spec, setup = () => ({})) {
  const dir = await mkdtemp(join(tmpdir(), "app-engine-validation-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const specPath = join(dir, "input.md");
  const stateDir = join(dir, "state");
  await writeFile(specPath, spec);
  const options = await setup(dir);

  let result;
  await assert.rejects(exec(process.execPath, [cli, "build", "--state-dir", stateDir, "--spec", specPath,
    "--package", join(dir, "missing-package"), "--runner", join(dir, "missing-runner")], { cwd: dir, ...options }), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stderr, "");
    result = JSON.parse(error.stdout);
    return true;
  });
  assert.equal(result.status, "invalid");
  await assert.rejects(access(stateDir), { code: "ENOENT" });
  return result.diagnostics;
}

test("a malformed requirement returns strict OpenSpec diagnostics before candidate work", async t => {
  const diagnostics = await checkRejection(t, `# List Specification

## Purpose

Keep a list of items that can be reviewed after they are added.

## Requirements

### Requirement: Add an item
The application SHALL add an item to the list.
`);
  assert.ok(diagnostics.some(issue => issue.level === "ERROR"
    && issue.path.includes("scenarios")
    && issue.message.includes("Requirement must have at least one scenario")));
});

test("strict OpenSpec rejects a requirement body over 500 characters before candidate work", async t => {
  const spec = title => `# List Specification

## Purpose

Open the browser to review the list of saved items.

## Requirements

### Requirement: View the list
The app SHALL display a list titled ${title}.

#### Scenario: The list has a title
- **WHEN** the user opens the list
- **THEN** the title is visible
`;
  const title = "x".repeat(500 - "The app SHALL display a list titled .".length);
  assert.equal((await validateSubmissionBytes(Buffer.from(spec(title)))).valid, true);
  const diagnostics = await checkRejection(t, spec(title + "x"));
  assert.ok(diagnostics.some(issue => issue.level === "WARNING"
    && issue.path === "requirements[0]"
    && issue.message.includes(">500 characters")));
});

test("an invalid validator report rejects the submission even when OpenSpec exits zero", async t => {
  const issue = { level: "ERROR", path: "requirements.0.scenarios", message: "Requirement must have a scenario" };
  const diagnostics = await checkRejection(t, "malformed", async dir => {
    const report = { items: [{ id: "submission", type: "spec", valid: false, issues: [issue] }] };
    const openspec = `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify(report)}'\n`;
    await writeFile(join(dir, "openspec"), openspec, { mode: 0o755 });
    return { env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` } };
  });
  assert.deepEqual(diagnostics, [issue]);
});
