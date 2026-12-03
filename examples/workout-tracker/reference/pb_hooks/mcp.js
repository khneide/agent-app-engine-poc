const workouts = require(`${__hooks}/workouts.js`);
const versions = ["2025-11-25", "2025-06-18"];
const weeklyTotals = {
    name: "weeklyTotals",
    description: "Count working sets from the given Monday through Sunday.",
    annotations: { readOnlyHint: true },
    inputSchema: {
        type: "object",
        properties: { weekStarting: { type: "string", format: "date", description: "Monday in YYYY-MM-DD format." } },
        required: ["weekStarting"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: { workingSets: { type: "integer", minimum: 0 } },
        required: ["workingSets"],
        additionalProperties: false,
    },
};

function rpcError(event, status, id, code, message) {
    return event.json(status, { jsonrpc: "2.0", id, error: { code, message } });
}

function post(event) {
    const header = event.request.header;
    const version = header.get("MCP-Protocol-Version");
    if (version && !versions.includes(version)) {
        return rpcError(event, 400, null, -32600, "Unsupported MCP protocol version.");
    }
    if (header.get("Content-Type").split(";")[0].trim().toLowerCase() !== "application/json") {
        return rpcError(event, 415, null, -32600, "Send Content-Type application/json.");
    }

    let request;
    try {
        request = JSON.parse(toString(event.request.body));
    } catch {
        return rpcError(event, 400, null, -32700, "Invalid JSON.");
    }
    if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
        return rpcError(event, 400, null, -32600, "Expected a JSON-RPC 2.0 request.");
    }
    const { id, method, params } = request;
    if (id === undefined) return event.noContent(202);
    if (typeof id !== "string" && !Number.isSafeInteger(id)) {
        return rpcError(event, 400, null, -32600, "Invalid request id.");
    }

    let result;
    switch (method) {
        case "initialize":
            if (typeof params?.protocolVersion !== "string" || !params.capabilities || !params.clientInfo) {
                return rpcError(event, 200, id, -32602, "Provide a protocol version, capabilities and client information.");
            }
            result = {
                protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
                capabilities: { tools: {} },
                serverInfo: { name: "workout-tracker", version: "1.0.0" },
            };
            break;
        case "ping":
            result = {};
            break;
        case "tools/list":
            result = { tools: [weeklyTotals] };
            break;
        case "tools/call": {
            if (params?.name !== weeklyTotals.name) return rpcError(event, 200, id, -32602, "Unknown tool.");
            const args = params.arguments;
            if (!args || !workouts.isMonday(args.weekStarting) || Object.keys(args).length !== 1) {
                result = { isError: true, content: [{ type: "text", text: "Provide weekStarting as a Monday in YYYY-MM-DD format." }] };
                break;
            }
            const { workingSets } = workouts.weeklyReport(event.app, args.weekStarting);
            const totals = { workingSets };
            result = { structuredContent: totals, content: [{ type: "text", text: JSON.stringify(totals) }] };
            break;
        }
        default:
            return rpcError(event, 200, id, -32601, "Method not found.");
    }
    return event.json(200, { jsonrpc: "2.0", id, result });
}

module.exports = { post };
