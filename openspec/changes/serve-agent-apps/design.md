# Local service and ChatGPT consumer

## Consumer skill

Package the [design-app skill](../../../clients/chatgpt/skills/design-app/SKILL.md) for the consuming agent alongside its MCP connection. Its entry point contains the decision criteria and a short OpenSpec outline. Two worked specifications show a new headless app and a revision used through a browser. The agent uses the skill before deciding to submit. The service accepts the same spec from any client and owns the independent executable checks.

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

## Independent verification for a new domain

Propose a separate verifier planning step that reads the preserved specification and emits declarative steps for a trusted interpreter. Give the interpreter general actions such as calling a declared MCP operation, interacting with a labeled browser control, comparing a structured field or visible value, and restarting a package with the same disposable data. Tie each assertion to a named scenario and its expected outcome. A free-form program supplied by a model or caller must not run with the trusted runner's privileges.

Validate the plan's coverage and supported steps, freeze it and its digest, then give the builder the spec. A missing expected outcome yields a clarification question. A clear requirement the interpreter cannot exercise yields a diagnostic identifying the current limit. Run the same checks after every repair. Keep the checks and runner outside the builder's workspace. Preserve scenario-level observations alongside the candidate and package digest. Existing hand-authored checks can continue to exercise known regressions.

For updates, give the verifier the base spec, its retained checks, and the revised spec. Carry forward applicable expectations, record which ones the new spec explicitly changes, and include a transition on data written by the base. Verify the exact package before using the existing conditional deployment and recovery logic.

## Process ownership and routing

The service owns app IDs, ports, managed processes, and availability. Persist the display name and deployment identity so a fresh conversation can find an app. A graceful service restart reopens previously running apps with their committed revision and app-specific data. Reconcile guards and update journals using the existing recovery rules. If process ownership is uncertain, report the recovery diagnostic.

Treat `describe_app` as a discovery proxy. Resolve the app ID locally, initialize MCP against that app's declared endpoint, and use `tools/list` to obtain its operation definitions. Associate the descriptions with the live revision. A package with MCP operations declares each operation's read or write effect as part of its verified interface. Reject unclassified operations and reject an effect mismatch before forwarding. A UI-only app can still be listed with its UI surface and an empty operation list. ChatGPT should request the MCP operations needed to perform the user's intended actions when it authors the spec.

Route `tools/call` using the current app and schemas even if the client describes an older operation. Keep a deployment stable for the duration of a forwarded call. For writes, carry the gateway request ID through to the app. The app stores the request identity, effect, and result in one database transaction so a lost response between app and gateway cannot duplicate a record. A replay with the same key and different inputs returns a conflict. Operation descriptions stay with the package. The gateway's top-level tool descriptions identify discovery, reads, and writes so ChatGPT can select the appropriate call.

Serialize deployment per app. An unconditional retry of the current revision reuses the ready process or restarts the same package and data. For a replacement, check the parent and expected revision before stopping the live process, then recheck under the deployment guard. An old conditional request that sees a newer revision returns a conflict. The client can inspect the current revision to resolve an uncertain deployment response.

## ChatGPT trial

Register the gateway once in ChatGPT web through a workspace that permits custom MCP writes. Use a private Secure MCP Tunnel to the loopback endpoint and select **No authentication** for the MCP server. The tunnel needs its own OpenAI configuration. A browser link is for a person using the local machine. ChatGPT operates the app through the gateway. [Custom MCP connection](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

At trial time choose a structured-data app the team has neither implemented nor written a runner for. Keep the prompts, submitted specs, frozen checks, revision IDs, tool calls, results, and independent observations with the trial. For example, a reader could ask for a book log, record finishing *Dune*, find it in a fresh conversation after restart, then add ratings to books already logged. Inspect the actual stored result via the declared surface at each stage. This illustrates the user journey. The live trial selects its own domain and data.

On an ordinary build or update request, ChatGPT submits, inspects, and deploys after a passing result. A clarification returns to the user. A failed build has no deployable revision. An explicit request to build only ends at verification. Service operations stay individually callable throughout.
