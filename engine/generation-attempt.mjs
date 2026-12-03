import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, open, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { checkDeclaredSurfaces } from "./app-surfaces.mjs";
import { candidatePackageDirectory, verifyCandidate } from "./build.mjs";
import { withIsolatedCandidate } from "./candidate-sandbox.mjs";
import { digestPackage, snapshotPackage } from "./package.mjs";
import { assembleGeneratedPackage, prepareRuntimeAssets } from "./prepare.mjs";
import { verifyPackage } from "./verify.mjs";
import { interpretVerification } from "./verification-interpreter.mjs";
import { readFrozenChecks } from "./verification-plan.mjs";

async function checkBasePackage(basePackageDir, basePackageDigest) {
  if (basePackageDir === undefined && basePackageDigest === undefined) return;
  if (basePackageDir === undefined || !basePackageDigest) {
    throw new Error("Update verification requires a base package and its published digest.");
  }
  const observedDigest = await digestPackage(basePackageDir).catch(error => {
    throw new Error(`Could not check the base package for verification: ${error.message}`, { cause: error });
  });
  if (observedDigest !== basePackageDigest) {
    throw new Error("The base package differs from its published digest.");
  }
}

async function runnerIdentity(path) {
  await access(path, constants.X_OK);
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error("Expected an executable file.");
    const hash = createHash("sha256");
    for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    return { path, entryDigest: `sha256:${hash.digest("hex")}` };
  } finally {
    await file.close();
  }
}

export function createAttemptVerifier({ buildDir, runnerPath, checks }) {
  const runnerEntry = runnerPath === undefined ? undefined : resolve(runnerPath);
  if (!runnerEntry && !checks) throw new Error("An acceptance runner or frozen acceptance checks are required.");
  const assetDir = join(buildDir, "runtime-assets");
  let runtime;
  let runner;

  async function checkRunner() {
    if (checks) return readFrozenChecks(buildDir, checks);
    let observed;
    try {
      observed = await runnerIdentity(runnerEntry);
    } catch (error) {
      throw new Error(`Acceptance runner is unavailable at ${runnerEntry}: ${error.message}`, { cause: error });
    }
    if (runner && runner.entryDigest !== observed.entryDigest) {
      throw new Error(`Acceptance runner changed during the build: ${runnerEntry}`);
    }
    runner ??= observed;
  }

  return async function check({ number, sourceDir, basePackageDir, basePackageDigest }) {
    const packageDir = candidatePackageDirectory(buildDir, number);
    const attemptDir = dirname(packageDir);
    const source = join(attemptDir, "source");
    const result = join(attemptDir, "result.json");
    const assembled = join(attemptDir, ".assembled");
    await mkdir(attemptDir, { recursive: true, mode: 0o700 });

    const attempt = { number, result: relative(buildDir, result) };
    let candidate;
    let infrastructure = false;
    let verification;
    let plan;
    try {
      await snapshotPackage(sourceDir, source);
      attempt.source = relative(buildDir, source);
      attempt.sourceDigest = await digestPackage(source);
    } catch (error) {
      candidate = { status: "failed", message: `Could not retain generated source: ${error.message}` };
      infrastructure = true;
    }

    if (!candidate) {
      try {
        plan = await checkRunner();
        runtime ??= await prepareRuntimeAssets({ assetDir });
      } catch (error) {
        candidate = { status: "failed", message: error.message };
        infrastructure = true;
      }
    }

    if (!candidate) {
      try {
        await assembleGeneratedPackage({ sourceDir: source, packageDir: assembled, assetDir });
        if (plan) await checkDeclaredSurfaces(assembled, plan);
      } catch (error) {
        candidate = { status: "failed", message: `Could not assemble generated package: ${error.message}` };
        await rm(assembled, { recursive: true, force: true });
      }
    }

    if (!candidate) {
      try {
        candidate = await verifyCandidate({
          candidateDir: assembled,
          packageDir,
          runnerPath: runnerEntry,
          async verify({ packageDigest }) {
            attempt.package = relative(buildDir, packageDir);
            attempt.packageDigest = packageDigest;
            await checkRunner();
            await checkBasePackage(basePackageDir, basePackageDigest);
            verification = await withIsolatedCandidate({ packageDir, basePackageDir },
              (packageDir, env, basePackageDir) => checks
                ? interpretVerification({ packageDir, basePackageDir, env, plan, identity: checks })
                : verifyPackage({ packageDir, basePackageDir, runnerPath: runnerEntry, env }));
            await checkBasePackage(basePackageDir, basePackageDigest);
            if (basePackageDigest !== undefined) attempt.basePackageDigest = basePackageDigest;
            await checkRunner();
            return verification;
          },
        });
        infrastructure = !verification || verification.exitCode === null
          || (candidate.status === "failed" && verification.exitCode === 0);
        if (verification?.exitCode === null) {
          candidate.message = verification.message ?? `Acceptance runner exited on ${verification.signal}.`;
        }
      } catch (error) {
        candidate = { status: "failed", message: error.message, verification };
        infrastructure = true;
      } finally {
        await rm(assembled, { recursive: true, force: true });
      }
    }

    const record = { ...attempt, ...candidate, infrastructure };
    await writeFile(result, `${JSON.stringify(record)}\n`, { flag: "wx", mode: 0o600 });
    return { candidate, attempt: record, runtime, runner };
  };
}
