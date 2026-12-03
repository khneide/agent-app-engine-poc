import { appWriteReceipt, connectAppMcp } from "./app-mcp.mjs";

export function describeAppOperations(apps, input) {
  return apps.describe(input, async (app, baseURL) => {
    if (!baseURL || !app.surfaces.mcp) return { ...app, operations: [] };
    try {
      const connection = await connectAppMcp(baseURL, app.surfaces.mcp.path);
      try {
        const operations = [...connection.operations.values()].map(({ definition }) => definition);
        return { ...app, operations };
      } finally {
        await connection.close();
      }
    } catch (error) {
      return { ...app, operations: [], status: "error", message: `Could not discover operations for ${app.appId}: ${error.message}` };
    }
  });
}

export function callAppOperation(apps, { appId, operation, arguments: args, requestId }, effect) {
  return apps.withLiveApp(appId, async app => {
    if (!app.surfaces.mcp) throw new Error(`App ${appId} has no MCP surface.`);
    const connection = await connectAppMcp(app.baseURL, app.surfaces.mcp.path);
    try {
      const live = connection.operations.get(operation)?.definition;
      if (!live) throw new Error(`Unknown operation ${operation} on ${appId}. Use describe_app to find current operations.`);
      if (live.effect !== effect) {
        const tool = live.effect === "read" ? "query_app" : "change_app_data";
        throw new Error(`Operation ${operation} has a ${live.effect} effect. Use ${tool}.`);
      }
      if (effect === "write" && !live.idempotent) {
        throw new Error(`Operation ${operation} does not declare write replay support. Deploy a revision with transactional write receipts.`);
      }
      connection.validateArguments(operation, args);
      const response = await connection.call(operation, args, requestId);
      const result = response.structuredContent ?? response.content;
      if (response.isError) {
        const detail = response.content?.filter(block => block.type === "text").map(block => block.text).join("\n");
        if (effect === "write" && result?.code === "request-id-conflict") {
          return { status: "conflict", code: result.code, message: detail || "This request ID is already recorded for a different write." };
        }
        return { status: "error", message: detail || `App ${appId} reported an error in ${operation}.`, result };
      }
      if (effect === "write") appWriteReceipt(response, requestId);
      return { status: "ok", result };
    } finally {
      await connection.close();
    }
  });
}
