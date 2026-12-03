import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsResultSchema, ToolSchema } from "@modelcontextprotocol/sdk/types.js";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { z } from "zod";

export const appWriteRequestIdKey = "app-engine/requestId";
const appWriteReceiptKey = "app-engine/writeReceipt";
const timeout = 5000;
const draft2020 = "https://json-schema.org/draft/2020-12/schema";
const draft7 = "http://json-schema.org/draft-07/schema";
const dialects = new Map([[draft2020, Ajv2020], [draft7, Ajv]]);
// JSON Schema allows a boolean subschema in properties. Let Ajv validate
// the whole schema while the SDK continues to parse the MCP tool metadata.
const objectSchema = z.object({ type: z.literal("object") }).catchall(z.json());
const operationList = ListToolsResultSchema.extend({
  tools: z.array(ToolSchema.extend({ inputSchema: objectSchema, outputSchema: objectSchema.optional() })),
});

export function appOriginURL(baseURL, path) {
  const url = new URL(path, baseURL);
  if (url.origin !== baseURL) throw new Error("App requests must stay on the app's origin.");
  return url;
}

function createValidators() {
  const instances = new Map();
  return (schema, label) => {
    try {
      const dialect = schema.$schema === undefined ? draft2020 : schema.$schema.replace(/#$/, "");
      const Validator = dialects.get(dialect);
      if (!Validator) throw new Error(`Unsupported JSON Schema dialect ${JSON.stringify(schema.$schema)}.`);
      if (!instances.has(dialect)) {
        instances.set(dialect, addFormats(new Validator({
          strict: false, strictSchema: true, ownProperties: true, addUsedSchema: false,
        })));
      }
      // The compiler resolves references within this schema only. An app can
      // reuse a schema ID in another operation or a later revision.
      return instances.get(dialect).compile(schema);
    } catch (error) {
      throw new Error(`Invalid ${label}: ${error.message}`, { cause: error });
    }
  };
}

function checkValue(validate, value, label) {
  if (!validate(value)) {
    const detail = validate.errors.map(error => `${error.instancePath || "/"} ${error.message}`).join(", ");
    throw new Error(`${label}: ${detail}`);
  }
}

async function listOperations(client, requestOptions) {
  const compile = createValidators();
  const operations = new Map();
  const cursors = new Set();
  let cursor;
  do {
    // The SDK's listTools caches output metadata for one page. Compile it as
    // we gather each page to validate results from earlier pages as well.
    const page = await client.request({ method: "tools/list", params: cursor ? { cursor } : {} },
      operationList, requestOptions);
    for (const tool of page.tools) {
      const { name, description, inputSchema, outputSchema, annotations, execution } = tool;
      if (operations.has(name)) throw new Error(`The app advertised ${name} more than once.`);
      if (typeof annotations?.readOnlyHint !== "boolean") {
        throw new Error(`App operation ${name} must declare its effect using annotations.readOnlyHint.`);
      }
      const definition = {
        name, description, effect: annotations.readOnlyHint ? "read" : "write", inputSchema, outputSchema,
        ...(!annotations.readOnlyHint && { idempotent: annotations.idempotentHint === true }),
      };
      operations.set(name, {
        definition,
        needsTask: execution?.taskSupport === "required",
        input: compile(inputSchema, `input schema for ${name}`),
        output: outputSchema && compile(outputSchema, `output schema for ${name}`),
      });
    }
    cursor = page.nextCursor;
    if (cursor && (cursors.has(cursor) || cursors.size >= 100)) throw new Error("The app's tool listing did not terminate.");
    cursors.add(cursor);
  } while (cursor);
  return operations;
}

export async function connectAppMcp(baseURL, path) {
  const url = appOriginURL(baseURL, path);
  const client = new Client({ name: "app-engine", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(url, {
    fetch(input, options) {
      if (new URL(input instanceof Request ? input.url : input).origin !== url.origin) {
        throw new Error("The MCP endpoint left the app's origin.");
      }
      return fetch(input, { ...options, redirect: "error" });
    },
  });
  try {
    const requestOptions = { timeout, signal: AbortSignal.timeout(15_000) };
    await client.connect(transport, requestOptions);
    const operations = await listOperations(client, requestOptions);
    return {
      operations,
      validateArguments(name, args) {
        checkValue(operations.get(name).input, args, `Invalid arguments for ${name}`);
      },
      async call(name, args, requestId) {
        const { needsTask, output } = operations.get(name);
        if (needsTask) throw new Error(`App operation ${name} requires MCP task execution, which the app service does not support.`);
        const result = await client.callTool({
          name, arguments: args,
          ...(requestId !== undefined && { _meta: { [appWriteRequestIdKey]: requestId } }),
        }, undefined, { timeout });
        const nestedReceipt = result.structuredContent?._meta?.[appWriteReceiptKey];
        if (requestId !== undefined && !result.isError && !result._meta?.[appWriteReceiptKey]
            && nestedReceipt?.requestId === requestId) {
          throw new Error("The app put the write receipt inside structuredContent. Return the full write helper result directly as the JSON-RPC result.");
        }
        if (output && !result.isError) {
          checkValue(output, result.structuredContent, `Invalid structured result for ${name}`);
        }
        return result;
      },
      close() { return client.close(); },
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export function appWriteReceipt(result, requestId) {
  const receipt = result._meta?.[appWriteReceiptKey];
  if (receipt?.requestId !== requestId || typeof receipt?.replayed !== "boolean") {
    throw new Error("The app did not return a write receipt for this request. Return the full write helper result directly as the JSON-RPC result and inspect the app before repeating the write.");
  }
  return receipt;
}
