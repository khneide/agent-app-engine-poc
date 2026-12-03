import { parseArgs } from "node:util";
import { buildPackage, inspectBuild } from "./build.mjs";
import { runDeployCommand } from "./deploy-command.mjs";
import { DeploymentConflictError } from "./deploy.mjs";
import { defaultMaxRepairs, generatePackage, revisePackage } from "./generate.mjs";

const usage = `Usage
  node engine/cli.mjs build --state-dir <dir> --spec <path> --package <dir> --runner <path>
  node engine/cli.mjs generate --state-dir <dir> --spec <path> --runner <path> [--max-repairs <count>]
  node engine/cli.mjs revise --state-dir <dir> --spec <path> --runner <path> --base-revision <id> [--max-repairs <count>]
  node engine/cli.mjs inspect --state-dir <dir> --build <id> [--spec]
  node engine/cli.mjs deploy --state-dir <dir> --revision <id> --app <id> --port <port> [--expected-base <id>]
  node engine/cli.mjs serve --state-dir <dir> [--port <port>] [--max-repairs <count>]`;
const buildOptions = {
  "state-dir": { type: "string" },
  spec: { type: "string" },
  package: { type: "string" },
  runner: { type: "string" },
};
const generateOptions = {
  "state-dir": { type: "string" },
  spec: { type: "string" },
  runner: { type: "string" },
  "max-repairs": { type: "string", default: String(defaultMaxRepairs) },
};
const reviseOptions = { ...generateOptions, "base-revision": { type: "string" } };
const inspectOptions = {
  "state-dir": { type: "string" },
  build: { type: "string" },
  spec: { type: "boolean" },
};
const deployOptions = {
  "state-dir": { type: "string" },
  revision: { type: "string" },
  app: { type: "string" },
  port: { type: "string" },
};
const serviceOptions = { "state-dir": { type: "string" } };

function readOptions(args, options, optionalOptions) {
  const { values } = parseArgs({ args, options: { ...options, ...optionalOptions } });
  for (const [name, option] of Object.entries(options)) {
    if (option.type === "string" && option.default === undefined && !values[name]) {
      throw new Error(`Missing required option --${name}\n${usage}`);
    }
  }
  return values;
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === "build") {
    const values = readOptions(args, buildOptions);
    const result = await buildPackage({
      stateDir: values["state-dir"], specPath: values.spec, candidateDir: values.package, runnerPath: values.runner,
    });
    console.log(JSON.stringify(result));
    if (result.status !== "passed") process.exitCode = 1;
  } else if (command === "generate" || command === "revise") {
    const operation = command === "revise" ? revisePackage : generatePackage;
    const values = readOptions(args, command === "revise" ? reviseOptions : generateOptions);
    if (!/^[0-9]+$/.test(values["max-repairs"])) throw new Error("--max-repairs must be a nonnegative integer.");
    const result = await operation({
      stateDir: values["state-dir"], specPath: values.spec, runnerPath: values.runner,
      maxRepairs: Number(values["max-repairs"]), baseRevisionId: values["base-revision"],
    });
    console.log(JSON.stringify(result));
    if (result.status !== "passed") process.exitCode = 1;
  } else if (command === "inspect") {
    const values = readOptions(args, inspectOptions);
    const result = await inspectBuild({ stateDir: values["state-dir"], buildId: values.build, spec: values.spec });
    if (values.spec) process.stdout.write(result);
    else console.log(JSON.stringify(result));
  } else if (command === "deploy") {
    const values = readOptions(args, deployOptions, { "expected-base": { type: "string" } });
    await runDeployCommand({
      stateDir: values["state-dir"], revisionId: values.revision, appId: values.app, port: values.port,
      expectedBase: values["expected-base"],
    });
  } else if (command === "serve") {
    const { startAppService, defaultServicePort } = await import("./service.mjs");
    const values = readOptions(args, serviceOptions, {
      port: { type: "string", default: String(defaultServicePort) },
      "max-repairs": { type: "string", default: String(defaultMaxRepairs) },
    });
    if (!/^[0-9]+$/.test(values.port)) throw new Error("--port must be a nonnegative integer.");
    if (!/^[0-9]+$/.test(values["max-repairs"])) throw new Error("--max-repairs must be a nonnegative integer.");
    const service = await startAppService({
      stateDir: values["state-dir"], port: Number(values.port), maxRepairs: Number(values["max-repairs"]),
    });
    const stopping = new Promise(resolve => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
    console.log(JSON.stringify({ status: "ready", url: service.url }));
    await stopping;
    await service.close();
  } else {
    throw new Error(usage);
  }
} catch (error) {
  const result = error instanceof DeploymentConflictError
    ? { status: "conflict", appId: error.appId, expectedBase: error.expectedBase, currentRevision: error.currentRevision }
    : { status: "error", message: error.message };
  console.error(JSON.stringify(result));
  process.exitCode = 1;
}
