# Decision log

## Accepted direction

| Decision | Rationale and consequence |
| --- | --- |
| Separate the consuming client, build service, and running app. | The client chooses what to build and which tools its agent sees. The service builds and deploys. The app remains usable directly between conversations. Client-side discovery, templates, and orchestration belong with the client or another layer above the service. |
| Use OpenSpec as the behavior input for the first experiment. | A hand-authored spec is enough to start. The builder owns design, tasks, code, and package creation. Let failures in this trial show where the input needs more structure. |
| Package each app as an independent PocketBase + HTMX application. | Each revision contains its schema migrations, operations, routes, views, and identified runtime versions. Durable records live with the deployment. Headless apps can expose an agent or API surface. Every app has at least one enabled surface. |
| Keep build and deployment distinct. | Generation can vary between builds. Store the accepted source and tested package per revision. Deployment runs that package. Maintain one live revision per app, keep the revision history, and surface detectable changes to client-visible operations during update review. |
| Store local build evidence and app data in a caller-selected state directory. | A fresh process can inspect a build and deploy its verified snapshot. An atomic build record publishes the revision and its evidence together, and deployment checks the package digest before startup. App data persists under its own app ID. This is the milestone 2 storage design. [Lifecycle design](../openspec/changes/prove-package-lifecycle/design.md) |
| Separate app modification from app use. | Deploying a schema and writing user records exercise different permissions. The first app starts empty. Tests populate disposable data through app operations. |
| Have the app declare what it exposes. | A general record query can be a declared operation. Enabling MCP exposes the operations selected for it. The consuming client decides which of those operations to present in a given agent session. |
| Keep updates attributable to a base revision. | A caller can edit one file while the builder produces a complete next revision. A stale build must not silently replace a newer live revision. Existing records need an explicit migration when a new stored-data invariant requires one. A rule on new entries can take effect prospectively. |
| Scope the first experiment to local, single-user apps with structured data. | Focus the trial on whether the input can produce a working app. App-specific operations can work on the app's own data. A standalone UI is sufficient for the UI surface. |

## Proposed implementation choices

- For milestone 3, keep the live model configurable and start with two repairs after the initial candidate. Use fixed builder outputs to test the limit repeatably and a separate live run to test whether the workout spec produces a passing package. [Generation design](../openspec/changes/generate-app-package/design.md)
- Use one Mastra build workflow and one builder agent for the planning, implementation, and repair stages. Keep OpenSpec validation, package startup, and test execution in ordinary code. The workflow is an implementation choice to evaluate during milestone 3. [Mastra workflows](https://mastra.ai/docs/workflows/overview)
- Start with a hand-authored acceptance runner and a known-good reference app. Keep verification independent of code generation. Automatic conversion of arbitrary scenarios into executable checks is a separate experiment.
- Reuse the same checked package for preview and deployment, with a disposable data directory for the preview. The client decides when a user sees a preview and when to deploy.

## Product direction for later experiments

The intended product is hosted. The user owns the app and can grant a consuming client authority to use it or modify it. One authenticated identity per consuming client is sufficient initially. Attribute requests to the client acting for the user, with a client-reported agent identifier where useful. A client can narrow tool exposure within its own sessions.

The working direction is a revocable standing creation grant from user to client. Use and modification are permissions on the resulting app. Consent wording and identity integration remain open. The local proof can run with a single development user.

Billing and analytics are deferred. The anticipated commercial relationship is with the agent developer. Multi-user apps, file uploads, embedded chat UI, and client-selectable older interface versions can each be tested separately. Scheduling belongs with the consuming client. Event subscriptions are a later capability for always-on agents.

When a decision changes, record the new choice, the evidence that changed it, and which spec or milestone it affects.
