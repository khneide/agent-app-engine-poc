import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { appWriteRequestIdKey, connectAppMcp } from "./app-mcp.mjs";

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("the app MCP client refuses an endpoint on another origin and refuses redirects", async t => {
  let targetRequests = 0;
  const other = await listen(t, (_request, response) => {
    targetRequests += 1;
    response.writeHead(500).end();
  });
  const base = await listen(t, (_request, response) => {
    response.writeHead(307, { location: `${other}/mcp` }).end();
  });
  await assert.rejects(connectAppMcp(base, `${other}/mcp`), /must stay on the app's origin/);
  await assert.rejects(connectAppMcp(base, "/mcp"));
  assert.equal(targetRequests, 0);
});

test("the app MCP client diagnoses a write receipt nested inside the structured result", async t => {
  const requestId = "record-example";
  const tool = {
    name: "recordEntry",
    annotations: { readOnlyHint: false, idempotentHint: true },
    inputSchema: { type: "object" },
    outputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
  };
  const entry = { title: "Example" };
  const helperResult = {
    content: [{ type: "text", text: JSON.stringify(entry) }],
    structuredContent: entry,
    _meta: { "app-engine/writeReceipt": { requestId, replayed: false } },
  };
  const base = await listen(t, async (request, response) => {
    if (request.method !== "POST") return response.writeHead(405).end();
    let body = "";
    for await (const chunk of request) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return response.writeHead(202).end();
    let result;
    switch (method) {
      case "initialize":
        result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1.0.0" } };
        break;
      case "tools/list":
        result = { tools: [tool] };
        break;
      case "tools/call":
        assert.equal(params._meta[appWriteRequestIdKey], requestId);
        result = { content: helperResult.content, structuredContent: helperResult };
        break;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  const connection = await connectAppMcp(base, "/mcp");
  try {
    await assert.rejects(connection.call(tool.name, entry, requestId), /write receipt inside structuredContent.*directly as the JSON-RPC result/);
  } finally {
    await connection.close();
  }
});
