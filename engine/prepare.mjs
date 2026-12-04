import { execFile } from "node:child_process";
import { constants, readFileSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { snapshotPackage } from "./package.mjs";

const exec = promisify(execFile);
const assetFiles = new URL("./package-assets/", import.meta.url);
const pins = JSON.parse(readFileSync(new URL("pins.json", assetFiles), "utf8"));
const sourceFolders = ["pb_hooks", "pb_migrations", "pb_public"];
const packageFiles = {
  "start": new URL("start", assetFiles),
  "pb_hooks/000-engine-local.pb.js": new URL("local.pb.js", assetFiles),
  "pb_hooks/app-engine-write.js": new URL("write-receipt.js", assetFiles),
  "pb_migrations/1000000001_engine_write_receipts.js": new URL("write-receipt-migration.js", assetFiles),
  "runtime/pocketbase": null,
  "runtime/LICENSE.md": null,
  "runtime/manifest.json": null,
  "pb_public/htmx.min.js": null,
};
const provisionedFiles = Object.keys(packageFiles);

export const stackSkills = pins.skills;

export function findProvisionedPath(path) {
  const normalized = path.toLowerCase();
  return provisionedFiles.find(file => {
    const reserved = file.toLowerCase();
    return normalized === reserved || normalized.startsWith(reserved + "/")
      || reserved.startsWith(normalized + "/");
  });
}

export const packageContract = `# Generated package contract

Declare the public surfaces from the spec in pb_hooks/app-surfaces.json, such as {"browser":{"path":"/"},"mcp":{"path":"/mcp"}}. Include an entry only for an enabled surface. Use the actual user-facing browser entrance and the exact MCP endpoint path, each without a query or fragment. Default to / for the browser entrance and /mcp for the MCP endpoint when the spec leaves the paths open.

Write app source under pb_hooks/, pb_migrations/, and pb_public/. The engine provides the launcher, PocketBase ${pins.pocketbase.version}, and HTMX ${pins.htmx.version}. Load HTMX from /htmx.min.js when needed. Leave these engine-provided files out of the source workspace:

${provisionedFiles.map(path => `- ${path}`).join("\n")}

The launcher runs in the foreground as \`start --port PORT --data-dir ABSOLUTE_DIRECTORY\`. It binds to 127.0.0.1, uses the supplied directory for durable data, and loads migrations and hooks from the package. Implement GET /healthz in an app-owned hook to return HTTP 200 when ready. Keep mutable app data in the supplied data directory. Use app features and assets that work locally without network access.

Put versioned PocketBase JS migrations in pb_migrations/ and route registrations such as \`routerAdd("GET", "/healthz", (e) => e.json(200, { status: "ok" }))\` in pb_hooks/*.pb.js. PocketBase runs hooks and migrations in its Goja JavaScript runtime with CommonJS, independently of Node.js. Static assets go in pb_public/. For an app route that serves HTML, generate full pages for direct navigation and fragments for HTMX requests as appropriate. The caller's spec defines the app's surfaces and behavior.

Use \`GET /healthz\` for readiness. For a custom HTML home page, add a separate \`GET /{$}\` route that matches only \`/\` and leaves static asset paths to PocketBase. To serve an HTML file from a hook, use \`return e.html(200, toString($os.readFile(path)))\`.

PocketBase serializes each handler into an isolated context. Define helpers inside the handler or load app-owned CommonJS helpers with \`require(__hooks + "/helpers.js")\` inside the handler so it can access them.

In a PocketBase route handler, read a request header with \`e.request.header.get("Origin")\`, parsed JSON or form fields with \`e.requestInfo().body\`, and a query parameter with \`e.request.url.query().get("name")\`. A parsed form field containing zero can arrive as the number \`0\`. Check for null, undefined, or empty text to detect absence, for example \`String(body.amount ?? "").trim()\`. [PocketBase request handling](https://pocketbase.io/docs/js-routing/)

Read the request authority from \`e.request.host\`. Set a response header with \`e.response.header().set("Allow", "POST")\`. The response header accessor is a method. [PocketBase response headers](https://pocketbase.io/docs/js-routing/#writing-response-headers)

For PocketBase ${pins.pocketbase.version} migrations, use the verified runtime field format when a community skill example shows an older schema. Set field-specific keys directly on each object in the collection's \`fields\` array. For example, \`{ name: "status", type: "select", values: ["pending", "done"], maxSelect: 1 }\`. A nested \`options\` object is not read as field settings in this runtime.

An optional PocketBase \`number\` field stores \`0\` for an omitted or null value. For behavior that distinguishes an absent number from an entered zero, track presence separately or choose a nullable field representation. [PocketBase number fields](https://pocketbase.io/docs/collections/#numberfield)

A PocketBase \`bool\` field with \`required: true\` accepts only \`true\`. Use \`required: false\` or omit \`required\` when \`false\` is a valid value, including for presence flags. [PocketBase bool field](https://github.com/pocketbase/pocketbase/blob/v${pins.pocketbase.version}/core/field_bool.go)

In PocketBase ${pins.pocketbase.version}, \`app.findRecordsByFilter(collection, filter, sort, limit, offset, params)\` returns all matches when \`limit <= 0\` and \`offset = 0\`. Use \`0, 0\` for an operation that promises a complete list. The sort argument is a comma-separated list of field names, with an optional \`+\` for ascending or \`-\` for descending, such as \`"name,-created"\`. SQL sort expressions such as \`"name COLLATE NOCASE ASC"\` are invalid in this argument. For custom ordering, use an empty sort argument, fetch all matches, and sort the complete result in JavaScript before any requested pagination. Bind user values with the final params argument. [PocketBase record queries](https://pocketbase.io/docs/js-records/#fetch-records-via-filter-expression)

If the caller declares an MCP surface, implement local Streamable HTTP MCP 2025-11-25. Use the specified endpoint path or default to \`/mcp\`. On both GET and POST, validate Origin before handling the request. A local same-origin service can compare a supplied Origin directly to \`"http://" + e.request.host\` and use \`return e.noContent(403)\` for an invalid value. Accept JSON-RPC 2.0 over POST and return JSON responses with the request ID. If the app provides no event stream, set the Allow response header to POST and use \`return e.noContent(405)\` for an otherwise valid GET. [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

Handle \`initialize\` with the negotiated protocol version, server information, and the tools capability when exposing tools. Acknowledge \`notifications/initialized\` and other accepted notifications with \`return e.noContent(202)\` to send HTTP 202 with an empty body. [MCP lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)

For tools, return names, descriptions, and object input schemas from \`tools/list\`. Set \`annotations: { readOnlyHint: true }\` for a read and \`annotations: { readOnlyHint: false, idempotentHint: true }\` for a write using the receipt helper below. Use JSON Schema 2020-12 by default or declare draft-07 with \`$schema\`. Keep schema references self-contained. Dispatch \`tools/call\` using \`params.name\` and \`params.arguments\`. Put the result object in \`result.structuredContent\` and include its serialized JSON as text content. An advertised output schema must match every successful structured result. [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

Wrap every MCP write with the provided receipt helper. In the tool-call dispatcher, use this pattern, adapting the collection, fields, and result to the spec:

\`\`\`javascript
const writes = require(__hooks + "/app-engine-write.js");
const result = writes.apply(event.app, params, (txApp, args) => {
    const record = new Record(txApp.findCollectionByNameOrId("entries"));
    record.set("title", args.title);
    txApp.save(record);
    return { id: record.id };
});
return event.json(200, { jsonrpc: "2.0", id, result });
\`\`\`

Pass the original MCP \`params\`, including \`_meta\`. The helper handles the gateway request ID and stores the callback's result. The returned object is the complete MCP tool result, including \`content\`, \`structuredContent\`, and receipt \`_meta\` on success. Return that object directly as the JSON-RPC \`result\` using the request's \`id\`. Validate domain input and throw on failure before returning a successful result. Catch a thrown transaction error in the dispatcher and send it as an MCP tool result with \`isError: true\`. Use \`txApp\` for every database read and write in the callback. Keep the callback synchronous and put only database effects inside it. The engine provisions the private \`app_engine_write_receipts\` collection. Leave that collection and the helper's result metadata under engine control. Browser routes can keep using their ordinary form handling.
`;

export async function prepareRuntimeAssets({ assetDir, signal }) {
  const destination = resolve(assetDir);
  signal?.throwIfAborted();
  await mkdir(destination, { mode: 0o700 });
  try {
    const prepare = fileURLToPath(new URL("prepare.py", assetFiles));
    const { stdout } = await exec("python3", [prepare, destination, "--json"], { signal });
    const metadata = JSON.parse(stdout);
    return { ...metadata, provisionedFiles };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw new Error(error.stderr?.trim() || error.message, { cause: error });
  }
}

export async function assembleGeneratedPackage({ sourceDir, packageDir, assetDir }) {
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !sourceFolders.includes(entry.name)) {
      throw new Error(`Unexpected app source entry ${JSON.stringify(entry.name)}. Write files under ${sourceFolders.join(", ")}.`);
    }
  }
  const destination = await snapshotPackage(sourceDir, packageDir);
  try {
    for (const folder of [...sourceFolders, "runtime"]) {
      await mkdir(join(destination, folder), { recursive: true });
    }
    for (const [name, localFile] of Object.entries(packageFiles)) {
      try {
        await copyFile(localFile ?? join(assetDir, name), join(destination, name), constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "EISDIR") throw error;
        throw new Error(`The generated source includes the engine-provided file ${name}.`, { cause: error });
      }
    }
    await chmod(join(destination, "start"), 0o755);
    return destination;
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
