import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digestPackage, snapshotPackage } from "./package.mjs";
import { findProvisionedPath, packageContract, stackSkills } from "./prepare.mjs";

const skillRoot = fileURLToPath(new URL("../.agents/skills/", import.meta.url));

function pathParts(path) {
  if (typeof path !== "string" || !path || /[\\\0]/.test(path)) {
    throw new Error("Use a relative file path.");
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) {
    throw new Error("Use a relative file path without empty segments, . or ..");
  }
  return parts;
}

async function sourceFile(root, path, mode = "read") {
  const parts = pathParts(path);
  if (mode !== "read") {
    const reserved = findProvisionedPath(path);
    if (reserved) throw new Error(`The engine provides ${reserved}. Choose an app-owned path instead.`);
  }
  const name = parts.pop();
  let parent = root;
  for (const part of parts) {
    parent = join(parent, part);
    if (mode === "create") {
      await mkdir(parent, { mode: 0o700 }).catch(error => {
        if (error.code !== "EEXIST") throw error;
      });
    }
    if (!(await lstat(parent)).isDirectory()) throw new Error("Source path must use ordinary directories.");
  }
  return join(parent, name);
}

function requireRegularFile(entry) {
  if (!entry.isFile() || entry.nlink !== 1) throw new Error("Expected a regular file without links.");
}

async function readText(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    requireRegularFile(await handle.stat());
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

async function fileList(root, prefix = "") {
  const files = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await fileList(join(root, entry.name), path + "/"));
    if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

export async function createBuilderWorkspace({ buildDir, base }) {
  const spec = await readFile(join(buildDir, "spec.md"), "utf8");
  const inputsDir = resolve(buildDir, "inputs");
  const workspaceDir = resolve(buildDir, "workspace");
  const sourceDir = join(workspaceDir, "source");
  const skills = stackSkills.map(skill => ({ ...skill, path: `skills/${skill.name}/SKILL.md` }));
  const inputs = { spec, contract: packageContract, skills };
  await mkdir(inputsDir, { mode: 0o700 });
  await mkdir(join(inputsDir, "skills"), { mode: 0o700 });
  await writeFile(join(inputsDir, "package-contract.md"), packageContract, { mode: 0o600, flag: "wx" });
  if (base) {
    inputs.baseRevisionId = base.revisionId;
    inputs.baseSpec = "base-spec.md";
    await writeFile(join(inputsDir, inputs.baseSpec), base.spec, { mode: 0o600, flag: "wx" });
  }
  for (const { name } of skills) {
    await snapshotPackage(join(skillRoot, name), join(inputsDir, "skills", name));
  }
  const inputPaths = new Set(["spec.md", ...await fileList(inputsDir)]);
  await mkdir(workspaceDir, { mode: 0o700 });
  if (base) {
    await snapshotPackage(base.sourceDir, sourceDir);
    if (await digestPackage(sourceDir) !== base.sourceDigest) {
      throw new Error(`The workspace source copy for base revision ${base.revisionId} differs from the source of the passing attempt.`);
    }
  } else {
    await mkdir(sourceDir, { mode: 0o700 });
  }

  // Model tools may run in parallel. Keep a replacement's read and write together.
  let pendingMutation = Promise.resolve();
  function mutateSource(edit) {
    const result = pendingMutation.then(edit);
    pendingMutation = result.catch(() => {});
    return result;
  }

  async function writeText(file, contents) {
    const temporary = join(workspaceDir, `.source-${randomUUID()}`);
    try {
      await writeFile(temporary, contents, { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  return {
    sourceDir,
    inputs,
    listInputs() { return [...inputPaths]; },
    async readInput(path) {
      if (!inputPaths.has(path)) throw new Error("The requested file is not a declared builder input.");
      if (path === "spec.md") return spec;
      return readText(join(inputsDir, path));
    },
    listSource() { return fileList(sourceDir); },
    async readSource(path) { return readText(await sourceFile(sourceDir, path)); },
    deleteSource(path) {
      return mutateSource(async () => {
        const file = await sourceFile(sourceDir, path);
        requireRegularFile(await lstat(file));
        await unlink(file);
      });
    },
    writeSource(path, contents) {
      return mutateSource(async () => {
        if (typeof contents !== "string") throw new Error("Source files must contain text.");
        const file = await sourceFile(sourceDir, path, "create");
        const existing = await lstat(file).catch(error => {
          if (error.code !== "ENOENT") throw error;
        });
        if (existing) requireRegularFile(existing);
        await writeText(file, contents);
      });
    },
    replaceSource(path, oldText, newText) {
      return mutateSource(async () => {
        if (typeof oldText !== "string" || !oldText || typeof newText !== "string") {
          throw new Error("Provide nonempty old text and replacement text.");
        }
        const file = await sourceFile(sourceDir, path, "edit");
        const contents = await readText(file);
        const index = contents.indexOf(oldText);
        if (index === -1 || contents.indexOf(oldText, index + 1) !== -1) {
          throw new Error("Old text must match exactly once. Read the file and use a unique snippet.");
        }
        await writeText(file, contents.slice(0, index) + newText + contents.slice(index + oldText.length));
      });
    },
  };
}
