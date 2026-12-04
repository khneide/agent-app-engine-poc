# Local service and agent consumers

## Consumer skill

Package the [design-app skill](../../../clients/chatgpt/skills/design-app/SKILL.md) for the consuming agent alongside its MCP connection. Its entry point contains the decision criteria and a short OpenSpec outline. Two worked specifications show a new headless app and a revision used through a browser. The agent uses the skill before deciding to submit. The service accepts the same spec from any client and owns the independent executable checks.

The ChatGPT package has a portable root `plugin.json` and the skill under `skills/`. A private local package can also reference one already registered server through `.app.json`. Hermes loads the shared skill directory into an isolated profile with one gateway entry. [Client setup](../../../README.md#package-the-chatgpt-skill)

Evaluate the skill on requests from domains outside its examples. Give fresh conversations the same starting apps, user prompts, and answers to clarifying questions, with and without the skill. Record the action taken, any unnecessary build or duplicate app, and whether the submitted spec covers the intended inputs, surfaces, and expected results. For the live trial, exercise the user's original requests against the running app from a fresh chat and compare outcomes with expectations recorded before the build.

## Public interface

Run a local service on the generation engine's supported macOS host. Give it a persistent state directory and one Streamable HTTP endpoint at `/mcp`. Keep package processes on loopback. Use the same validator, workflow, verifier, and deployment functions as the local commands. A separate REST API can be added when a consumer needs it.

| MCP tool | Inputs | Result |
| --- | --- | --- |
| `submit_build` | `spec` as OpenSpec Markdown, optional `baseRevisionId` for updates and `requestId` for replay | Validation issues, or a durable `buildId` and status |
| `get_build` | `buildId`, optional `includeSpec` | Status and stage, clarification question, failure with scenario diagnostics, or passing `revisionId` and check results. For updates include the parent, interface changes, and migration summary. Return the exact accepted spec when requested. |
| `deploy_app` | `appId`, `revisionId`, optional display `name` at creation, `expectedBase` for replacement | App ID, live revision, readiness, and local URL for a declared browser UI, or a deployment diagnostic |
| `list_apps` | None | Persisted app IDs, display names, live revisions, and availability |
| `describe_app` | `appId` | App details, live revision and its `buildId`, declared surfaces, and the schemas and effects of available MCP operations |
| `query_app` | `appId`, `operation`, `arguments` | Result of the app's declared read operation |
| `change_app_data` | `appId`, `operation`, `arguments`, `requestId` | Result of the app's declared write, including the original result on replay |

The initial build requires only `spec`. The consumer should send a stable request ID on submission so it can retry a lost response. Persist the key, input identity, and accepted build together. A corrected submission after clarification uses a new key. A consumer can inspect a pending build on a later turn. A build interrupted by service shutdown must eventually report a result or an interruption diagnostic.

The service uses the MCP SDK's stateless Streamable HTTP transport on loopback. The submission receipt holds a digest of the optional request key, a digest of the spec and base, and the accepting process ID. A request key selects the build directory. The engine renames the new build directory into place with the receipt, spec, and accepted status together, so one concurrent submission can start the workflow. Retries read that durable receipt. Graceful shutdown drains admitted builds. On startup, the service records an interruption for pending service builds whose accepting process has exited. CLI builds have no service receipt.

## Independent verification for a new domain

The separate verifier planner reads the preserved OpenSpec and emits declarative steps for a trusted interpreter. It runs as a Mastra agent with no file or execution tools. The interpreter calls discovered MCP operations, interacts with labeled browser controls, compares structured fields or visible values, and restarts packages with the same disposable data. Each case belongs to a named scenario. The browser checks use exact accessible labels and interact only with the package origin.

The workflow validates scenario coverage and supported actions and retains `checks.json` and its SHA-256 digest before creating the builder workspace. A missing expected outcome yields a clarification question. A clear requirement the interpreter cannot exercise yields a diagnostic identifying the current limit. Each attempt loads the same checks by digest, gives each case separate disposable data, and records scenario observations alongside the candidate digest. Existing hand-authored checks can continue to exercise known regressions.

For browser scenarios, the verifier reads the computed foreground or background color of exact visible text. A zero-based data row index can distinguish repeated text in an accessible table. Whole data row comparisons verify associated cell values, and equality verifies both order and cardinality. An empty comparison can require the table to be present or explicitly permit its absence. Plan validation recognizes common explicit wording about rendered colors, row counts, order and associated values in scenario outcomes. The planner still interprets scenario prose and selects concrete setup data. Retained plans remain executable and revisions can add missing browser observations.

For updates, the planner receives the base spec, its retained checks, and the revised spec. The workflow carries applicable checks forward and records which expectations the revised spec explicitly changes. For a transition, the interpreter writes data through the base app, stops it, and starts the candidate against the same disposable data. The candidate phase requires a new observation. Verify the exact package before using the existing conditional deployment and recovery logic.

## Process ownership and routing

The service owns app IDs, ports, managed processes, and availability. Persist the display name and deployment identity so a fresh conversation can find an app. A graceful service restart reopens previously running apps with their committed revision and app-specific data. Reconcile guards and update journals using the existing recovery rules. If process ownership is uncertain, report the recovery diagnostic.

The service records the display name in the app catalog before starting a verified package. The deployed revision marker in the engine's app directory is the authority for which package to reopen. A restart opens cataloged apps whose revision has committed. Standalone CLI deployments remain outside the catalog until managed explicitly. The gateway assigns loopback ports and retains the live port across an update when it owns the previous process. Each app has a gate that lets outstanding calls finish before deployment changes its process.

An app declares its browser entrance and MCP endpoint in the digest-covered file `pb_hooks/app-surfaces.json`. Each enabled surface has a `path`. When checks are derived, the engine matches that declaration to paths exercised on the candidate before verifying the candidate. For a prior derived build without this file, the service uses the browser and MCP paths exercised against the candidate in its frozen plan. A legacy package without a declaration or such evidence can still be deployed through the standalone CLI.

Treat `describe_app` as a discovery proxy. Resolve the app ID locally, initialize MCP against that app's declared endpoint, and use `tools/list` to obtain its operation definitions. Associate the descriptions with the live revision. Each tool explicitly sets `annotations.readOnlyHint` to `true` for reads or `false` for writes. Independent verification checks these declarations and the JSON Schemas in the live listing. The gateway compiles the current schemas with JSON Schema 2020-12 by default or explicit draft-07, without resolving external references, and validates arguments before forwarding. It also validates successful structured results when the package advertises an output schema. UI-only and unavailable apps retain their deployment details and return an empty operation list. ChatGPT should request the MCP operations needed to perform the user's intended actions when it authors the spec.

Route `tools/call` using the current app and schemas even if the client describes an older operation. Keep a deployment stable for the duration of a forwarded call. The gateway requires `idempotentHint` on writes and sends the request ID in MCP metadata. Generated app packages provide a write helper and a private PocketBase receipt collection. The helper binds an app-local request ID to the operation and canonical arguments. It commits the structured result with the effect in one transaction, using a unique key and PocketBase's serialized writes. A replay returns the recorded result. A different valid write using the same request ID returns a conflict. The gateway checks receipt metadata on successful writes and exposes the original app result. The derived verifier repeats successful candidate writes on disposable data and checks the receipt and exact result before observing the requested record behavior. Older base packages can still seed revision checks. Operation descriptions stay with the package.

Serialize deployment per app. An unconditional retry of the current revision reuses the ready process or restarts the same package and data. For a replacement, check the parent and expected revision before stopping the live process, then recheck under the deployment guard. An old conditional request that sees a newer revision returns a conflict. The client can inspect the current revision to resolve an uncertain deployment response.

If candidate startup fails, the service lets the deployment function restore the data, then tries to start the prior revision. The failed update still returns the startup error. The response reports whether the prior app resumed or is unavailable, and an unsuccessful recovery retains its own diagnostic for discovery.

## Consumer trials

Run the live trials in Hermes with one direct connection to the loopback gateway. For ChatGPT usage, register the gateway once in ChatGPT web through a workspace that permits custom MCP writes. Use a private Secure MCP Tunnel to the loopback endpoint and select **No authentication** for the MCP server. The tunnel needs its own OpenAI configuration. A browser link is for a person using the local machine. The consuming agent operates the app through the gateway. [Custom MCP connection](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

At trial time choose a structured-data app the team has neither implemented nor written a runner for. Keep the prompts, submitted specs, frozen checks, revision IDs, tool calls, results, and independent observations with the trial. For example, a reader could ask for a book log, record finishing *Dune*, find it in a fresh conversation after restart, then add ratings to books already logged. Inspect the actual stored result via the declared surface at each stage. This illustrates the user journey. The live trial selects its own domain and data.

On an ordinary build or update request, the consuming agent submits, inspects, and deploys after a passing result. A clarification returns to the user. A failed build has no deployable revision. An explicit request to build only ends at verification. Service operations stay individually callable throughout.
