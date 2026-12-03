# Decision log

## Accepted direction

| Decision | Rationale and consequence |
| --- | --- |
| Separate the consuming client, build service, and running app. | The client chooses what to build and which tools its agent sees. The service builds and deploys. The app remains usable directly between conversations. Client-side discovery, templates, and orchestration belong with the client or another layer above the service. |
| Use OpenSpec as the behavior input for the first experiment. | A hand-authored spec is enough to start. The builder owns design, tasks, code, and package creation. Let failures in this trial show where the input needs more structure. |
| Package each app as an independent PocketBase + HTMX application. | Each revision contains its schema migrations, operations, routes, views, and identified runtime versions. Durable records live with the deployment. Headless apps can expose an agent or API surface. Every app has at least one enabled surface. |
| Keep build and deployment distinct. | Generation can vary between builds. Store the accepted source and tested package per revision. Deployment runs that package. Maintain one live revision per app, keep the revision history, and surface detectable changes to client-visible operations during update review. |
| Store local build evidence and app data in a caller-selected state directory. | A fresh process can inspect a build and deploy its verified snapshot. An atomic build record publishes the revision and its evidence together, and deployment checks the package digest before startup. App data persists under its own app ID. This is the milestone 2 storage design. [Lifecycle design](../openspec/changes/prove-package-lifecycle/design.md) |
| Run generation in one Mastra workflow with one configurable builder agent. | The workflow records a plan and executes implementation and bounded repair. Ordinary code validates the input, prepares and verifies candidates, and publishes the passing snapshot. A scripted builder exercises the same stages without credentials. The repair limit defaults to two per build. [Generation design](../openspec/changes/generate-app-package/design.md) |
| Give the model file capabilities and isolate generated package processes. | Planning can read declared inputs, and implementation and repair can edit app source through scoped file tools. On macOS the engine runs generated packages under an OS profile that grants read access to the snapshot, writes to the supplied data directory, and a loopback listener on the assigned port. PocketBase uses `sendfile` to reply on accepted sockets. The profile permits that check on the app's TCP port when the operation has no remote endpoint. Tests still deny new outbound connections, including a connection bound to that source port. The independent runner uses an engine launcher that applies the same profile to every start. Generation requires this isolation backend for verification and deployment. [Generation design](../openspec/changes/generate-app-package/design.md) |
| Send one graceful stop signal through the engine's runner launcher. | The launcher forwards SIGTERM to PocketBase so it can finish closing its log database. A group SIGTERM also reaches PocketBase directly and can interrupt that shutdown before the runner reads the request diagnostic. Forwarding a single signal leaves group SIGKILL available for cleanup. |
| Separate app modification from app use. | Deploying a schema and writing user records exercise different permissions. The first app starts empty. Tests populate disposable data through app operations. |
| Have the app declare what it exposes. | A general record query can be a declared operation. Enabling MCP exposes the operations selected for it. The local proof uses Streamable HTTP at `/mcp` if the caller declares MCP and leaves the path open. The consuming client decides which of those operations to present in a given agent session. [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) |
| Keep updates attributable to a base revision. | A caller can edit one file while the builder produces a complete next revision. A stale build must not silently replace a newer live revision. Existing records need an explicit migration when a new stored-data invariant requires one. A rule on new entries can take effect prospectively. |
| Commit local updates through the deployed revision marker. | A sibling journal holds the stopped app's full data copy before startup can run migrations. The marker lets recovery distinguish a failed attempt that needs its prior records restored from a committed update whose migrated records are current. A forcibly interrupted controller retains its guard until the operator confirms that both processes have stopped. [Update recovery design](../openspec/changes/revise-used-app/design.md#applying-the-tested-package) |
| Scope the first experiment to local, single-user apps with structured data. | Focus the trial on whether the input can produce a working app. App-specific operations can work on the app's own data. A standalone UI is sufficient for the UI surface. |

## Proposed implementation choices

- For milestone 4, seed the builder from the named revision's passing source snapshot and give the independent runner both packages. A fresh installation can pass even when a candidate loses access to existing records. [Update design](../openspec/changes/revise-used-app/design.md)
- Start with a hand-authored acceptance runner and a known-good reference app. Keep verification independent of code generation. Automatic conversion of arbitrary scenarios into executable checks is a separate experiment.
- Reuse the same checked package for preview and deployment, with a disposable data directory for the preview. The client decides when a user sees a preview and when to deploy.

## Product direction for later experiments

The intended product is hosted. The user owns the app and can grant a consuming client authority to use it or modify it. One authenticated identity per consuming client is sufficient initially. Attribute requests to the client acting for the user, with a client-reported agent identifier where useful. A client can narrow tool exposure within its own sessions.

The working direction is a revocable standing creation grant from user to client. Use and modification are permissions on the resulting app. Consent wording and identity integration remain open. The local proof can run with a single development user.

Billing and analytics are deferred. The anticipated commercial relationship is with the agent developer. Multi-user apps, file uploads, embedded chat UI, and client-selectable older interface versions can each be tested separately. Scheduling belongs with the consuming client. Event subscriptions are a later capability for always-on agents.

When a decision changes, record the new choice, the evidence that changed it, and which spec or milestone it affects.
