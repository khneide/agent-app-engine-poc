import { once } from "node:events";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { DeploymentConflictError } from "./deploy.mjs";
import { createAppManager } from "./service-apps.mjs";
import { createBuildService } from "./service-builds.mjs";
import { callAppOperation, describeAppOperations } from "./service-operations.mjs";

const host = "127.0.0.1";
const version = "1.0.0";
export const defaultServicePort = 8787;

export function toolResult(result) {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result,
    ...(["invalid", "conflict", "error"].includes(result.status) && { isError: true }),
  };
}

export function appServiceTool(handler) {
  return async input => {
    try {
      return toolResult(await handler(input));
    } catch (error) {
      if (error instanceof DeploymentConflictError) {
        const { message, appId, expectedBase, currentRevision } = error;
        return toolResult({ status: "conflict", message, appId, expectedBase, currentRevision });
      }
      return toolResult({ status: "error", message: error.message });
    }
  };
}

function registerBuildTools(server, builds) {
  const markdown = z.string().refine(value => value.isWellFormed(), "Markdown must be valid Unicode.");
  server.registerTool("submit_build", {
    description: "Start a build with either spec (complete behavioral OpenSpec) or appendToBase (new requirements only). An update uses the live baseRevisionId. Use appendToBase to keep existing requirement blocks verbatim and optionally replace Purpose. Replay identical inputs and requestId after a lost reply, then inspect the build with get_build.",
    inputSchema: z.strictObject({
      spec: markdown.optional().describe("Complete OpenSpec Markdown for a new app or any revision. Omit when using appendToBase."),
      appendToBase: z.strictObject({
        requirements: markdown.describe("Complete new ### Requirement: blocks with #### Scenario: examples. Start with the first requirement heading."),
        purpose: markdown.optional().describe("Replacement prose for the base spec's Purpose section. Omit to keep its current purpose."),
      }).optional().describe("Append new requirements to the accepted spec of baseRevisionId. Omit spec when using this option."),
      baseRevisionId: z.string().min(1).optional().describe("Live revision to start from when revising an app"),
      requestId: z.string().min(1).optional().describe("Stable idempotency key for exactly this submission"),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }, appServiceTool(builds.submit));

  server.registerTool("get_build", {
    description: "Inspect a pending or finished build. Use view summary for polling and actionable diagnostics. Use view full for the complete stored build record, including attempt history and runner output. Set includeSpec to retrieve the exact accepted spec with either view.",
    inputSchema: z.strictObject({
      buildId: z.string().min(1).describe("Build ID from submit_build or app discovery"),
      includeSpec: z.boolean().optional().describe("Include the exact accepted OpenSpec Markdown"),
      view: z.enum(["summary", "full"]).optional().describe("Summary for progress and failure excerpts, or full for the complete build record (default)"),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, appServiceTool(builds.get));
}

function registerAppTools(server, apps) {
  const appId = z.string().min(1).describe("Stable app ID from list_apps");
  server.registerTool("deploy_app", {
    description: "Start a passing revision. Choose an app ID and optional display name for a new app. When updating, use the same app ID and provide its expected live revision as expectedBase.",
    inputSchema: z.strictObject({
      appId, revisionId: z.string().min(1),
      name: z.string().trim().min(1).optional(),
      expectedBase: z.string().min(1).optional(),
    }),
    annotations: { readOnlyHint: false },
  }, appServiceTool(apps.deploy));

  server.registerTool("list_apps", {
    description: "Find previously deployed apps by name or ID and see their current revisions and availability.",
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, appServiceTool(apps.list));

  server.registerTool("describe_app", {
    description: "Find an app's current revision, build ID, public surfaces, availability, and live operation schemas. Discover which operations read or write before calling query_app or change_app_data. Use the build ID with get_build to recover the accepted spec.",
    inputSchema: z.strictObject({ appId }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, appServiceTool(input => describeAppOperations(apps, input)));

  const operationInput = z.strictObject({
    appId,
    operation: z.string().min(1).describe("An operation name from describe_app"),
    arguments: z.record(z.string(), z.json()).describe("Arguments matching the operation's live input schema"),
  });
  server.registerTool("query_app", {
    description: "Call a declared read operation on a running app. Discover the operation name and argument schema with describe_app first.",
    inputSchema: operationInput,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, appServiceTool(input => callAppOperation(apps, input, "read")));

  server.registerTool("change_app_data", {
    description: "Call a declared write operation to change records in a running app. Discover its operation name and arguments with describe_app first. If a response is lost, repeat the same request ID, operation, and arguments to retrieve the original result.",
    inputSchema: operationInput.extend({
      requestId: z.string().min(1).refine(value => value.isWellFormed(), "Use a request ID with valid Unicode.")
        .describe("Stable ID for the intended write. Choose a different ID for a different write."),
    }),
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, appServiceTool(input => callAppOperation(apps, input, "write")));
}

export async function startAppService({
  stateDir, port = defaultServicePort, maxRepairs, builder, verificationPlanner, registerTools,
}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("The service port must be an integer from 0 through 65535.");
  }
  const builds = createBuildService({ stateDir, maxRepairs, builder, verificationPlanner });
  const apps = createAppManager({ stateDir });
  await builds.recoverInterrupted();
  const app = createMcpExpressApp({ host });
  app.all("/mcp", async (request, response) => {
    const origin = request.get("origin");
    // The SDK's Express helper checks the Host header against loopback names.
    if (origin !== undefined && origin !== `http://${request.get("host")}`) {
      response.status(403).end();
      return;
    }
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).end();
      return;
    }

    const server = new McpServer({ name: "app-engine", version });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      registerBuildTools(server, builds);
      registerAppTools(server, apps);
      registerTools?.(server, apps);
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } finally {
      await server.close();
    }
  });

  let listener;
  try {
    await apps.restore();
    listener = app.listen(port, host);
    await once(listener, "listening");
  } catch (error) {
    await apps.close().catch(() => {});
    throw error;
  }
  let shutdown;
  return {
    url: `http://${host}:${listener.address().port}/mcp`,
    apps,
    close() {
      shutdown ??= (async () => {
        const closed = new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
        await Promise.all([closed.finally(() => apps.close()), builds.drain()]);
      })();
      return shutdown;
    },
  };
}
