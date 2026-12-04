# Agent app engine — working design

**Status** · Proposal for discussion. Edit this page as we settle the architecture. The [engine OpenSpec](../openspec/specs/app-build/spec.md) defines current service behavior. The [decision log](decisions.md) records adopted choices and their rationale, and the [development process](development.md) tracks implementation milestones.

The customer of the build API is a client agent solving a problem on someone’s behalf. A wellness agent, for example, might commission a workout tracker, let the user log sets in a browser, and later query weekly totals from chat. The proposed public contract is to submit the behavior the app must deliver, resolve material ambiguities, and receive a tested revision the agent can deploy and use.

## From an agent’s request to a running app

```mermaid
flowchart TD
    accTitle: Agent app build and deployment
    accDescr: The client and engine clarify the spec. Independent acceptance checks and a build plan converge on the packaged candidate. A passing revision can be deployed separately.
    C["Client agent using the authoring skill"]
    M["MCP adapter"]
    X["A2A adapter (proposed)"]
    Q["Build service<br/>Submit, clarify, resume"]
    F["Requirements format adapter<br/>Validate and normalize"]
    S["Accepted requirements and examples<br/>Canonical requirements model"]
    D["Declarative JSON domain specs<br/>Data, behavior, UI and design"]
    I["Compose the dependency graph<br/>Check bindings and review scenarios"]
    E["Freeze independent acceptance checks"]
    T["Select a supported build target"]
    H["Available targets, tier, cost<br/>and performance requirements"]
    P["Plan affected work"]
    L["Prior revision<br/>Specs, source and artifacts"]
    B["Specialist builders<br/>Implement and integrate"]
    K["Package the candidate"]
    V["Verify the package on disposable data"]
    R["Publish tested revision and evidence"]
    A["Deploy revision to an app"]

    C <--> M
    C <--> X
    M <--> Q
    X <--> Q
    Q --> F --> S
    S --> D
    S --> E
    D --> I
    I -->|Conflict to owning specialist| D
    I -->|Validated baseline| T
    H --> T
    T --> P
    L -->|On update| P
    P --> B --> K --> V
    E --> V
    V -->|Failure diagnostics, bounded repair| B
    V -->|Pass| R
    R -->|Separate deployment request| A
```

### Public API and clarification

The client can reach the same build service through protocol adapters. MCP is the first entry point. A proposed A2A adapter would translate task messages into the same core operations. The core owns build IDs, pending questions, accepted answers, retry behavior, permissions, and revisions. For example, both an MCP tool result and an A2A task update can report the same pending question. Either adapter can deliver an authorized answer to the build. An app commissioned through A2A can still expose MCP tools to its users.

The authoring skill helps the client describe purpose, actors, surfaces, data, behavior, styling, and examples in a supported requirements format. A client with an exact visual composition can optionally supply its layout as part of that contract. A client that says “make it calm and easy to read outdoors” delegates design choices. A headless app can be specified entirely through its operations and outcomes.

The engine asks a focused question when plausible answers would yield observably different apps. “Should a warm-up count toward the weekly total?” belongs with the client agent. Index selection belongs with the engine. The client can answer from its context, ask the person when necessary, or delegate the exchange to a subagent. A durable request identifier lets it disconnect and resume. The engine preserves the submission, answers, and resolved spec. If a supported target cannot meet a requirement, the client gets the specific conflict to resolve.

### Requirements formats

The build API accepts a document in a supported format over either client protocol. A **format adapter** validates the source and translates it into a versioned **canonical requirements model**, the common representation used for clarification, domain specs, and acceptance planning. OpenSpec is the first adapter. Existing submissions that omit the format keep their OpenSpec interpretation. New adapters can support a project-defined format or an emerging standard. Clients can discover supported formats and versions before submitting.

Keep the original document alongside the normalized requirements and record the format, version, and adapter version. Each requirement and example links back to its source. If a valid source leaves an outcome ambiguous, carry that question into clarification. If an adapter cannot represent an explicit constraint, report the constraint and its location to the client. This prevents a translation from silently weakening the acceptance criteria.

**Adapter conformance check.** Express the same workout requirement in two formats. Both must preserve the expected result that two working sets and one warm-up yield three history entries and a weekly count of two. On a revision, changing only the source format should appear in the submission history and produce an empty behavioral diff.

### Internal domain specs

Specialists exchange declarative JSON so the engine can inspect their output and builders can use it in any supported language. Define each artifact’s structure once in JSON Schema. The engine validates incoming artifacts against those schemas at runtime and derives TypeScript types from them to catch mistakes in the composer during development. Clients can submit any supported requirements format.

| Spec | What it owns | Example |
| --- | --- | --- |
| Data | Record identity, relationships, constraints, and what an update must preserve or transform. | A set has an optional weight. An omitted weight and an explicit zero must remain distinguishable. |
| Behavior and operations | Reads, writes, calculations, permissions, and promised inputs and results. Derive MCP tool definitions for agent-callable operations. | Both the browser and `weeklyTotals` count working sets for the selected week. |
| UI | Screens, navigation, information hierarchy, interactions, and bindings to operations. | Submitting the form adds the set to the selected week’s history. |
| Design | Theme, typography, color, spacing, density, and explicit visual requirements. | Reusable semantic design tokens can express the accent color across renderers. [Design Tokens format](https://www.designtokens.org/tr/2025.10/format/) |

### Specification integration

A **specification baseline** is a small JSON manifest that pins the exact domain artifacts by content digest. Each specialist declares bindings by stable ID in its own artifact. The TypeScript composer resolves those bindings into a **typed dependency graph**. For a scratchpad, the Save button invokes `saveNote`, which creates a `Note` and writes `Note.text`. Those declarations supply the edges automatically. Following them in reverse identifies which consumers to recheck when a field changes.

The composer checks **referential integrity**, type compatibility, required inputs, and **reachability** from declared entry points. A misspelled operation name can pass JSON Schema validation as a string, yet fail composition because it resolves to nothing. If the Save button cannot reach its promised write, composition fails. An MCP operation exposed directly to agents is itself a valid entry point.

The coordinator agent reviews meaning across the linked specs. A form can supply a valid number and still violate the workout requirement by turning blank weight into zero. The coordinator routes that conflict to the owning specialist and asks the client when the intended outcome is ambiguous. The independent verifier checks what the packaged app actually does against expectations derived from the accepted client requirements. [Current verification design](../openspec/changes/serve-agent-apps/design.md)

## Choosing the app target and the factory workers

At each point where implementations are expected to vary, document the contract, supported capabilities, failure outcomes, and a shared check every implementation must pass. For a protocol adapter, the check is to submit a build, disconnect during clarification, resume it, and retry the answer without starting a second build. For a renderer, it is to complete the same user task and meet its accessibility requirements. Add an extension point when there is a concrete alternative to accommodate.

```mermaid
flowchart TB
    accTitle: Two independent implementation choices
    accDescr: The engine selects a tested stack for the app. Separately, each factory role can use a configured provider and model on a managed or user-controlled worker.
    subgraph APP["App implementation"]
        direction TB
        REQ["Resolved app requirements<br/>and service policy"]
        PRO["Choose a tested combination"]
        OUT["Database, language, renderer,<br/>package format and deployment target"]
        REQ --> PRO --> OUT
    end
    subgraph AI["Factory intelligence"]
        direction TB
        ROLE["Role and task<br/>Clarify, design, implement or review"]
        CFG["Per-role configuration<br/>Provider, model, runner and budget"]
        API["Managed worker<br/>Model API"]
        LOCAL["User-controlled worker<br/>Local CLI"]
        ROLE --> CFG
        CFG --> API
        CFG --> LOCAL
    end
```

**App target.** Start with the existing PocketBase, HTMX, and local bundle. As targets are added, filter tested combinations by hard requirements, then rank eligible options by cost, tier, and service policy. Keep the chosen target pinned across revisions unless a change calls for a new one. HTMX, A2UI, and json-render are candidate renderers. A shared Postgres deployment is a candidate backend. The client’s public spec describes the guarantees it needs.

**Factory workers.** Configure the provider, model, and execution location per role. One provider may clarify requirements while another implements them. Each worker receives a scoped task and returns artifacts or diagnostics. Ordinary code controls stage transitions, budgets, packaging, and pass/fail decisions. [Specialist and evaluator workflows](https://www.anthropic.com/engineering/building-effective-agents)

**Self-hosted and hosted editions.** Use one open-source engine. An operator can run it locally, and a paid service can run it with managed workers, app deployment, tenancy, and billing. A hosted customer could pair a worker on their own computer to pull assigned jobs and run a locally authenticated CLI. Validate each provider’s integration and subscription terms before offering it. OpenAI documents Codex access through eligible ChatGPT plans. Anthropic distinguishes signing into its unmodified Claude Code CLI from a service routing requests through users’ consumer credentials. [Codex plan access](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) · [Claude Code integration terms](https://code.claude.com/docs/en/legal-and-compliance)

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
