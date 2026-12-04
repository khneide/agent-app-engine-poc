# Agent app engine — working design

**Status** · Proposal for discussion. Edit this page as we settle the architecture. The [engine OpenSpec](../openspec/specs/app-build/spec.md) defines current service behavior. The [decision log](decisions.md) records adopted choices and their rationale, and the [development process](development.md) tracks implementation milestones.

The customer of the build API is a client agent solving a problem on someone’s behalf. A wellness agent, for example, might commission a workout tracker, let the user log sets in a browser, and later query weekly totals from chat. The proposed public contract is to submit the behavior the app must deliver, resolve material ambiguities, and receive a tested revision the agent can deploy and use.

## From an agent’s request to a running app

The boxes name logical components whose contracts can be specified independently. Arrows show the requests or artifacts they exchange. The Client Agent and its authoring skill belong to the caller.

```mermaid
flowchart TD
    accTitle: Engine components for build and deployment
    accDescr: A client submits a build through a protocol adapter. Specification review and independent acceptance planning feed the build. Deployment requires a separate request and a tested revision.
    C(["Client Agent"])
    A["Protocol Adapter"]
    Q["Build Service"]
    F["Requirements Format Adapter"]
    D["Domain Spec Author"]
    I["Spec Composer"]
    S["Spec Coordinator"]
    E["Acceptance Planner"]
    T["Target Selector"]
    P["Build Planner"]
    B["Package Builder"]
    K["Packager"]
    V["Package Verifier"]
    R["Revision Store"]
    G["Deployment Service"]
    Y["Deployment Adapter"]
    L["App Launcher"]

    C <--> A
    A <-->|Build requests and questions| Q
    Q <-->|Source and normalized requirements| F
    Q -->|Accepted requirements| D
    Q -->|Accepted requirements| E
    D -->|Domain specs| I
    I -->|Linked specs or diagnostics| S
    S -->|Request corrections| D
    S -.->|Unresolved intent| Q
    S -->|Validated baseline| T
    T -->|Baseline and selected target| P
    R -.->|Base revision for updates| P
    P -->|Affected work| B
    B -->|Candidate source| K
    K -->|Candidate package| V
    E -->|Frozen checks| V
    V -->|Repair diagnostics| B
    V -->|Passing package and evidence| R
    A -->|Separate deployment request| G
    R -->|Tested revision| G
    G -->|Apply pinned package| Y
    V -->|Disposable environment| L
    Y -->|Target environment| L
```

### Component responsibilities

| Component | Responsibility and handoff |
| --- | --- |
| Protocol Adapter | Maps protocol messages to build and deployment requests and translates replies for the caller. |
| Build Service | Owns the durable build ID, permissions, clarification history, retries, and workflow progress. Supplies accepted requirements to both planning paths. |
| Requirements Format Adapter | Validates a submission and returns normalized requirements with source references or diagnostics. |
| Domain Spec Author | Produces or revises a domain artifact from accepted requirements and any applicable base artifact. Each domain can have its own specialist. |
| Spec Composer | Resolves stable references and checks contracts across artifacts. Produces a typed dependency graph or diagnostics. |
| Spec Coordinator | Reviews the linked specs against client scenarios, routes conflicts, and approves a versioned baseline when they agree. |
| Acceptance Planner | Derives and freezes executable checks from accepted requirements and applicable base scenarios, independently of the builders. |
| Target Selector | Selects a tested combination that meets the requirements and service policy, or reports a capability gap. |
| Build Planner | Compares the baseline, target, and base revision to identify work to perform and artifacts to reuse. |
| Package Builder | Produces and integrates source for affected features, then repairs failures within the build’s budget. |
| Packager | Bundles candidate source and pinned runtime assets into an identifiable package for verification. |
| Package Verifier | Exercises the exact package on disposable data, including upgrades where applicable. Returns evidence or repair diagnostics. |
| Revision Store | Publishes the passing revision with its package, baseline, source, and evidence. Supplies the identified snapshot for updates and deployment. |
| Deployment Service | Authorizes the request, checks the expected base, selects the pinned package, and records the live revision after readiness. |
| Deployment Adapter | Applies the package to the target environment, preserves its data across retries, and reports readiness or recovery diagnostics. |
| App Launcher | Starts the exact package against a supplied data environment and exposes readiness and shutdown to verification and deployment callers. |

### Public API and clarification

Each Protocol Adapter exposes the same build lifecycle. The Build Service owns pending questions and accepts authorized answers by build ID, including after a disconnect.

The authoring skill helps the client describe purpose, actors, surfaces, data, behavior, styling, and examples in a supported requirements format. A client with an exact visual composition can optionally supply its layout as part of that contract. A client that says “make it calm and easy to read outdoors” delegates design choices. A headless app can be specified entirely through its operations and outcomes.

The engine asks a focused question when plausible answers would yield observably different apps. “Should a warm-up count toward the weekly total?” belongs with the client agent. Index selection belongs with the engine. The client can answer from its context, ask the person when necessary, or delegate the exchange to a subagent. A durable request identifier lets it disconnect and resume. The engine preserves the submission, answers, and resolved spec. If a supported target cannot meet a requirement, the client gets the specific conflict to resolve.

### Requirements formats

The build API accepts a document in a supported format over any supported protocol. The Requirements Format Adapter translates it into a versioned **canonical requirements model** for clarification, domain specs, and acceptance planning. Clients can discover supported formats and versions before submitting. Existing submissions that omit a format retain their original interpretation.

Keep the original document alongside the normalized requirements and record the format, version, and adapter version. Each requirement and example links back to its source. If a valid source leaves an outcome ambiguous, carry that question into clarification. If an adapter cannot represent an explicit constraint, report the constraint and its location to the client. This prevents a translation from silently weakening the acceptance criteria.

**Adapter conformance check.** Express the same workout requirement in two formats. Both must preserve the expected result that two working sets and one warm-up yield three history entries and a weekly count of two. On a revision, changing only the source format should appear in the submission history and produce an empty behavioral diff.

### Internal domain specs

Specialists exchange declarative JSON so the engine can inspect their output and builders can use it in any supported language. Define each artifact’s structure once in JSON Schema. The engine validates incoming artifacts against those schemas at runtime and derives TypeScript types from them to catch mistakes in the composer during development. Clients can submit any supported requirements format.

| Spec | What it owns | Example |
| --- | --- | --- |
| Data | Record identity, relationships, constraints, and what an update must preserve or transform. | A set has an optional weight. An omitted weight and an explicit zero must remain distinguishable. |
| Behavior and operations | Reads, writes, calculations, permissions, and promised inputs and results. Derive tool definitions for the app’s declared interfaces. | Both the browser and `weeklyTotals` count working sets for the selected week. |
| UI | Screens, navigation, information hierarchy, interactions, and bindings to operations. | Submitting the form adds the set to the selected week’s history. |
| Design | Theme, typography, color, spacing, density, and explicit visual requirements. | Reusable semantic design tokens can express the accent color across renderers. [Design Tokens format](https://www.designtokens.org/tr/2025.10/format/) |

### Specification integration

A **specification baseline** is a small JSON manifest that pins the exact domain artifacts by content digest. Each specialist declares bindings by stable ID in its own artifact. The TypeScript composer resolves those bindings into a **typed dependency graph**. For a scratchpad, the Save button invokes `saveNote`, which creates a `Note` and writes `Note.text`. Those declarations supply the edges automatically. Following them in reverse identifies which consumers to recheck when a field changes.

The composer checks **referential integrity**, type compatibility, required inputs, and **reachability** from declared entry points. A misspelled operation name can pass JSON Schema validation as a string, yet fail composition because it resolves to nothing. If the Save button cannot reach its promised write, composition fails. An operation exposed directly to agents is itself a valid entry point.

The coordinator agent reviews meaning across the linked specs. A form can supply a valid number and still violate the workout requirement by turning blank weight into zero. The coordinator routes that conflict to the owning specialist and asks the client when the intended outcome is ambiguous. The independent verifier checks what the packaged app actually does against expectations derived from the accepted client requirements. [Current verification design](../openspec/changes/serve-agent-apps/design.md)

## Choosing the app target and the factory workers

The Target Selector pins a tested combination to the app revision. It first filters by required capabilities, then ranks eligible targets by cost, tier, and service policy. Separately, the Worker Router uses the task’s role, budget, and operator configuration to select execution resources for factory work. A worker returns artifacts or diagnostics. The Build Service owns stage transitions and repair budgets.

```mermaid
flowchart LR
    accTitle: Extension points for app targets and factory workers
    accDescr: The target selector chooses a compatible set of application components. The worker router independently selects a runner and provider for each factory task.
    subgraph APP["App target"]
        T["Target Selector"]
        DB["Data Backend"]
        UI["UI Renderer"]
        RT["Language Runtime"]
        K["Packager"]
        Y["Deployment Adapter"]
        T --> DB
        T --> UI
        T --> RT
        T --> K
        T --> Y
    end
    subgraph AI["Worker execution"]
        W["Worker Router"]
        X["Worker Runner"]
        M["Model Provider Adapter"]
        W -->|Task and execution settings| X
        W -->|Provider and model selection| M
        X -->|Model work| M
    end
```

| Additional component | Responsibility |
| --- | --- |
| Data Backend | Supplies the app’s required storage, query, transaction, and migration capabilities. |
| UI Renderer | Presents the UI and design specs on a supported surface and binds interactions to operations. Used for apps with a UI. |
| Language Runtime | Executes the generated app code and defines its runtime and dependency requirements. |
| Worker Router | Resolves role configuration into a compatible runner, provider, model, and budget. |
| Worker Runner | Runs a scoped task in the selected environment and returns artifacts, diagnostics, and execution status. |
| Model Provider Adapter | Maps model work and results to the selected provider’s interface using the runner’s authorized credentials. |

## Implementation options

The component names above are the vocabulary for future contracts. The table lists the implementation choices identified so far.

| Component | Current implementation or initial proposal | Options to evaluate |
| --- | --- | --- |
| Protocol Adapter | MCP gateway | A2A task interface over the same build service |
| Requirements Format Adapter | Strict OpenSpec by default for existing callers | A project-defined format or another behavioral requirements standard |
| Domain Spec Author | Proposed specialists for data, behavior and operations, UI, and design | Add a specialist when a new domain needs its own artifact and checks |
| Package Builder | Model-assisted builder or scripted builder for deterministic trials | Multiple builders with distinct implementation roles |
| Data Backend | App-local PocketBase | Shared PostgreSQL with per-app isolation |
| UI Renderer | HTMX views | A2UI or json-render with a component catalog |
| Language Runtime | JavaScript hooks in the PocketBase runtime | Additional languages and runtimes once a tested target requires them |
| Packager | Self-contained local app bundle | Additional formats accepted by a supported deployment target |
| Deployment Adapter | Local deployment with an app-specific data directory | Managed cloud deployment |
| Worker Runner | Local engine workflow | Managed worker or paired worker on the operator’s machine |
| Model Provider Adapter | OpenAI-compatible model endpoint | Provider APIs or a locally authenticated Codex or Claude Code CLI on a compatible runner |

The client interface and the generated app’s interface are independent. For example, a client using A2A could commission an app that exposes MCP tools. Each interchangeable implementation needs a conformance check. A protocol adapter should support disconnecting during clarification and retrying an answer against the same build. A renderer should complete the same user task and meet its accessibility requirements.

**Self-hosted and hosted editions.** Both use the same open-source engine. The hosted service can add managed workers, app hosting, tenancy, and billing. A paired worker can keep CLI credentials on the operator’s machine. Validate subscription-backed integrations against each provider’s terms before offering them. [Codex plan access](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) · [Claude Code integration terms](https://code.claude.com/docs/en/legal-and-compliance)

## How a styling-only revision should work

Suppose the client asks, “Make the accent green.” Start from the named base revision, amend its design spec, and record the diff. Reuse the data and operation artifacts. Regenerate the affected UI assets, package the candidate, and verify the result. Green text with insufficient contrast can fail a visual requirement even when the color value itself is correct.

Each revision should identify its parent, accepted spec, versioned domain specs, target and tool versions, source, reused and changed artifacts, package digest, and verification results. A deployment retry uses the exact tested package and the app’s durable records. This makes it possible to answer both “What changed?” and “Which package passed?” [Bazel build caching](https://bazel.build/remote/caching) · [SLSA build provenance](https://slsa.dev/spec/v1.2/build-provenance)

## Proposed milestones

These are candidate increments beyond the [existing PoC milestones](development.md). Each row gives us a result we can examine before committing to the next.

| Increment | Exit demonstration |
| --- | --- |
| 1. Agent-to-agent clarification | A client submits an ambiguous request, disconnects, resumes, answers a material question, and receives a tested app on the existing stack. |
| 2. Versioned domain specs and selective revisions | Catch the blank-weight/zero conflict before building. A theme change and a weekly calculation change then produce different baseline diffs, reuse unaffected artifacts, and preserve existing records. |
| 3. Configurable factory workers | Two roles use different providers in one build. An interrupted task resumes and the independent verifier exercises the resulting package. |
| 4. A second renderer | HTMX and one component renderer implement the same workout spec and pass the same behavioral and accessibility scenarios. |
| 5. Self-hosted release and hosted pilot | An independent operator runs the engine locally. A hosted customer uses the same public API with managed execution and then with a paired local worker. |
| 6. A second backend and deployment target | Shared Postgres passes create, write, retry, restart, and upgrade scenarios. Two apps sharing the database retain isolation. Add another language or package format when a concrete target needs it. |

## Open for discussion

- What evidence tells the engine that a requirement needs clarification, and when may the client agent settle it on the user’s behalf?
- Which UI and styling guarantees should travel across renderers, and when should an exact client-authored layout constrain target selection?
- Which bindings and cross-spec checks are needed in the first two increments? Use the theme change and the calculation change to test that choice.
