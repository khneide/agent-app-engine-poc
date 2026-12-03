import { once } from "node:events";
import { deployRevision } from "./deploy.mjs";

export async function runDeployCommand({ stateDir, revisionId, appId, port, expectedBase }) {
  const shutdown = new AbortController();
  const interrupted = once(shutdown.signal, "abort");
  const interrupt = () => shutdown.abort();
  process.on("SIGTERM", interrupt);
  process.on("SIGINT", interrupt);

  let deployment;
  try {
    deployment = await deployRevision({ stateDir, revisionId, appId, port, expectedBase, signal: shutdown.signal });
    if (shutdown.signal.aborted) return;
    const { baseURL } = deployment;
    const line = JSON.stringify({ status: "ready", appId, revisionId, baseURL });
    await new Promise((resolve, reject) => {
      const onError = error => reject(error);
      process.stdout.once("error", onError);
      process.stdout.write(`${line}\n`, error => {
        if (error) {
          reject(error);
        } else {
          process.stdout.removeListener("error", onError);
          resolve();
        }
      });
    });
    await Promise.race([deployment.wait(), interrupted]);
  } catch (error) {
    if (error !== shutdown.signal.reason) throw error;
  } finally {
    try {
      await deployment?.stop();
    } finally {
      process.removeListener("SIGTERM", interrupt);
      process.removeListener("SIGINT", interrupt);
    }
  }
}
