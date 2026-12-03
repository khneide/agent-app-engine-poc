import { spawn } from "node:child_process";
import { resolve } from "node:path";

export async function verifyPackage({ packageDir, basePackageDir, runnerPath, env }) {
  const runner = resolve(runnerPath);
  const args = ["--package", resolve(packageDir)];
  if (basePackageDir !== undefined) args.push("--base-package", resolve(basePackageDir));
  const child = spawn(runner, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });

  return new Promise(resolve => {
    let launchError;
    child.once("error", error => { launchError = error; });
    child.once("close", (code, signal) => {
      const result = { exitCode: launchError ? null : code, signal, stdout, stderr };
      if (launchError) result.message = `Could not start acceptance runner ${runner}: ${launchError.message}`;
      resolve(result);
    });
  });
}
