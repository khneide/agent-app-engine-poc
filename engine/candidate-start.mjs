import { spawn } from "node:child_process";
import { once } from "node:events";
import { isAbsolute } from "node:path";
import { isolatedLaunchCommand } from "./candidate-sandbox.mjs";

try {
  const [packageDir, temporaryRoot, ...args] = process.argv.slice(2);
  const [portFlag, port, dataFlag, dataDir] = args;
  if (args.length !== 4 || portFlag !== "--port" || dataFlag !== "--data-dir"
      || !/^[0-9]+$/.test(port) || !isAbsolute(dataDir)) {
    throw new Error("Usage: start --port PORT --data-dir ABSOLUTE_DIRECTORY");
  }
  const command = await isolatedLaunchCommand({ packageDir, temporaryRoot, port: Number(port), dataDir });
  const child = spawn(command.executable, command.args, {
    cwd: command.cwd,
    env: command.env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const forward = signal => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  try {
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 1;
  } finally {
    process.removeListener("SIGINT", forward);
    process.removeListener("SIGTERM", forward);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
