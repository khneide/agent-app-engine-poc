import { execFile } from "node:child_process";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const sandbox = "/usr/bin/sandbox-exec";
const profile = fileURLToPath(new URL("./candidate-sandbox.sb", import.meta.url));
const shim = fileURLToPath(new URL("./candidate-start.mjs", import.meta.url));

export class CandidateSandboxError extends Error {
  code = "CANDIDATE_SANDBOX_UNAVAILABLE";
}

export async function isolatedLaunchCommand({ packageDir, dataDir, port, temporaryRoot, probe = false }) {
  if (process.platform !== "darwin") {
    throw new CandidateSandboxError("Generated packages require the macOS candidate sandbox.");
  }
  const packagePath = await realpath(packageDir);
  const dataPath = await realpath(dataDir);
  if (temporaryRoot) {
    const within = relative(temporaryRoot, dataPath);
    if (within === "" || within === ".." || within.startsWith(".." + sep) || isAbsolute(within)) {
      throw new Error("The runner must place candidate data beneath its disposable TMPDIR.");
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Candidate port must be an integer from 1 through 65535.");
  }
  return {
    executable: sandbox,
    args: [
      "-f", profile,
      "-D", `PACKAGE_DIR=${packagePath}`,
      "-D", `DATA_DIR=${dataPath}`,
      "-D", `PORT=${port}`,
      ...(probe ? ["/usr/bin/true"] : [join(packagePath, "start"), "--port", String(port), "--data-dir", dataPath]),
    ],
    cwd: packagePath,
    env: { PATH: "/usr/bin:/bin", HOME: dataPath, TMPDIR: dataPath, LANG: "C.UTF-8" },
  };
}

function shellLiteral(text) {
  return "'" + text.replaceAll("'", "'\\''") + "'";
}

// The runner retains its usual launcher interface. It receives an engine-owned
// launcher so it cannot accidentally start the snapshot outside the sandbox.
export async function withIsolatedCandidate({ packageDir }, run) {
  const work = await realpath(await mkdtemp(join(tmpdir(), "engine-verification-")));
  try {
    const launchDir = join(work, "launcher");
    const dataRoot = join(work, "disposable");
    await mkdir(launchDir, { mode: 0o700 });
    await mkdir(dataRoot, { mode: 0o700 });

    const { executable, args, cwd, env } = await isolatedLaunchCommand({
      packageDir, dataDir: dataRoot, port: 1, probe: true,
    });
    try {
      await exec(executable, args, { cwd, env, timeout: 5000 });
    } catch (error) {
      const details = error.stderr?.trim() || error.message;
      throw new CandidateSandboxError(`Could not start the macOS candidate sandbox: ${details}`, { cause: error });
    }

    const launcher = join(launchDir, "start");
    const argv = [process.execPath, shim, await realpath(packageDir), dataRoot].map(shellLiteral).join(" ");
    await writeFile(launcher, `#!/bin/sh\nexec ${argv} "$@"\n`, { mode: 0o700, flag: "wx" });
    const runnerEnv = { ...process.env, TMPDIR: dataRoot, TEMP: dataRoot, TMP: dataRoot, APP_ENGINE_CANDIDATE_LAUNCHER: launcher };
    delete runnerEnv.OMLX_API_KEY;
    delete runnerEnv.OPENAI_API_KEY;
    return await run(launchDir, runnerEnv);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
