const collectionName = "app_engine_write_receipts";
const requestIdKey = "app-engine/requestId";
const receiptKey = "app-engine/writeReceipt";

function canonical(value) {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (value !== null && typeof value === "object") {
        const entries = Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key]));
        return "{" + entries.join(",") + "}";
    }
    return JSON.stringify(value);
}

function errorResult(code, message) {
    return { isError: true, structuredContent: { code }, content: [{ type: "text", text: message }] };
}

function successResult(json, requestId, replayed) {
    return {
        structuredContent: JSON.parse(json),
        content: [{ type: "text", text: json }],
        _meta: { [receiptKey]: { requestId, replayed } },
    };
}

function apply(app, params, effect) {
    const requestId = params._meta?.[requestIdKey];
    if (typeof requestId !== "string" || !requestId.length) {
        return errorResult("request-id-required", "Provide an app-engine/requestId in the MCP request metadata.");
    }

    const args = params.arguments ?? {};
    const key = $security.sha256(JSON.stringify(requestId));
    const identity = $security.sha256(canonical([params.name, args]));
    let result;
    app.runInTransaction(txApp => {
        const collection = txApp.findCollectionByNameOrId(collectionName);
        const [existing] = txApp.findRecordsByFilter(collection, "request_key = {:key}", "", 1, 0, { key });
        if (existing) {
            result = existing.getString("input_identity") === identity
                ? successResult(existing.getString("result"), requestId, true)
                : errorResult("request-id-conflict", "This request ID is already recorded for a different write.");
            return;
        }

        const json = JSON.stringify(effect(txApp, args));
        result = successResult(json, requestId, false);
        if (!result.structuredContent || typeof result.structuredContent !== "object" || Array.isArray(result.structuredContent)) {
            throw new Error("A write operation must return a structured result object.");
        }
        const receipt = new Record(collection);
        receipt.set("request_key", key);
        receipt.set("input_identity", identity);
        receipt.set("result", json);
        txApp.save(receipt);
    });
    return result;
}

module.exports = { apply };
