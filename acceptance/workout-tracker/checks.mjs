import { withScenario } from "./lifecycle.mjs";

export async function runPackageChecks(packageDir) {
  const scenario = "Package starts and restarts";
  await withScenario(packageDir, scenario, app => app.restart());
  console.log(`PASS ${scenario} (launcher)`);
  const { runWorkoutChecks } = await import("./workouts.mjs");
  await runWorkoutChecks(packageDir);
}

export async function runChecksWithTransport(packageDir) {
  await runPackageChecks(packageDir);
  const scenario = "MCP handles GET and rejects invalid origins";
  await withScenario(packageDir, scenario, async ({ baseURL }) => {
    const failures = [];
    const invalidOrigin = "https://untrusted.example";
    const probes = [
      { method: "GET", originLabel: "without Origin", expected: 405 },
      { method: "GET", origin: new URL(baseURL).origin, originLabel: "with the app's Origin", expected: 405 },
      { method: "GET", origin: invalidOrigin, originLabel: "with invalid Origin", expected: 403 },
      { method: "POST", origin: invalidOrigin, originLabel: "with invalid Origin", expected: 403 },
    ];

    for (const { method, origin, originLabel, expected } of probes) {
      const headers = { Accept: "text/event-stream" };
      if (origin) headers.Origin = origin;
      const request = { method, headers, redirect: "manual", signal: AbortSignal.timeout(5_000) };
      if (method === "POST") {
        headers.Accept = "application/json, text/event-stream";
        headers["Content-Type"] = "application/json";
        request.body = JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "initialize",
          params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "workout-transport-check", version: "1.0.0" } },
        });
      }
      const response = await fetch(new URL("/mcp", baseURL), request);
      await response.body?.cancel();
      if (response.status !== expected) {
        failures.push(`${method} /mcp ${originLabel} expected HTTP ${expected}, observed HTTP ${response.status}`);
      }
    }
    if (failures.length) throw new Error(failures.join("\n"));
  });
  console.log(`PASS ${scenario}`);
}
