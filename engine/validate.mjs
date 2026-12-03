import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const specId = "submission";

async function runOpenSpec(root) {
  try {
    const { stdout, stderr } = await exec(
      "openspec", ["validate", specId, "--type", "spec", "--strict", "--no-interactive", "--json"],
      { cwd: root, env: { ...process.env, OPENSPEC_TELEMETRY: "0" } },
    );
    return { stdout, stderr, code: 0 };
  } catch (error) {
    if (typeof error.code === "number") {
      return { stdout: error.stdout, stderr: error.stderr, code: error.code };
    }
    if (error.code === "ENOENT") {
      throw new Error("Install the OpenSpec CLI and make sure openspec is on PATH", { cause: error });
    }
    throw error;
  }
}

function readReport({ stdout, stderr, code }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch (error) {
    throw new Error(`OpenSpec did not return JSON (exit ${code})${stderr ? `: ${stderr.trim()}` : ""}`, { cause: error });
  }
  const item = report?.items?.length === 1 ? report.items[0] : undefined;
  if (item?.id !== specId || item.type !== "spec" || typeof item.valid !== "boolean" || !Array.isArray(item.issues)) {
    throw new Error(`OpenSpec did not report validation for the submitted spec (exit ${code}): ${stdout.trim()}`);
  }
  if (item.valid && code !== 0) {
    throw new Error(`OpenSpec reported a valid spec but exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`);
  }
  return item;
}

export async function validateSubmissionBytes(bytes) {
  const root = await mkdtemp(join(tmpdir(), "app-engine-spec-"));
  try {
    const specDir = join(root, "openspec", "specs", specId);
    await mkdir(specDir, { recursive: true });
    await writeFile(join(specDir, "spec.md"), bytes);
    const report = readReport(await runOpenSpec(root));
    return report.valid ? { valid: true, bytes } : { valid: false, diagnostics: report.issues };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function validateSubmission(specPath) {
  return validateSubmissionBytes(await readFile(specPath));
}
