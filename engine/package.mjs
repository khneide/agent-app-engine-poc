import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { cp, lstat, mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

// The caller owns the destination's parent. The candidate supplies regular files
// and directories, with PocketBase's default pb_data directory reserved for state.
export async function snapshotPackage(sourceDir, destinationDir) {
  const source = await realpath(sourceDir);
  if (!(await stat(source)).isDirectory()) {
    throw new Error(`Candidate package must be a directory (${source})`);
  }

  const snapshot = resolve(destinationDir);
  await mkdir(snapshot, { mode: 0o700 });
  try {
    await cp(source, snapshot, {
      recursive: true,
      async filter(path) {
        const entry = await lstat(path);
        const name = relative(source, path);
        if (entry.isDirectory()) return name !== "pb_data";
        if (entry.isFile()) return true;
        const type = entry.isSymbolicLink() ? "symbolic link" : "special file";
        throw new Error(`Cannot snapshot ${JSON.stringify(name)} because it is a ${type}. Use regular files and directories.`);
      },
    });
  } catch (error) {
    try {
      await rm(snapshot, { recursive: true, force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `${error.message}\nRemoving the incomplete snapshot failed. ${cleanupError.message}`);
    }
    throw error;
  }
  return snapshot;
}

export async function digestPackage(packageDir) {
  const tree = createHash("sha256");

  async function add(path) {
    const entry = await lstat(path);
    const name = relative(packageDir, path);
    const mode = entry.mode & 0o7777;
    if (entry.isDirectory()) {
      tree.update(`${JSON.stringify([name, "directory", mode])}\n`);
      for (const child of (await readdir(path)).sort()) await add(join(path, child));
      return;
    }
    if (!entry.isFile()) throw new Error(`Cannot check ${JSON.stringify(name)}. Expected a regular file or directory.`);

    const contents = createHash("sha256");
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    for await (const chunk of createReadStream(path, { flags })) contents.update(chunk);
    tree.update(`${JSON.stringify([name, "file", mode, contents.digest("hex")])}\n`);
  }

  await add(packageDir);
  return `sha256:${tree.digest("hex")}`;
}
