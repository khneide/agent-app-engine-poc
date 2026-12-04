# Agent App Engine — Service Design

**Design proposal.** This document defines the service an agent can request, the contracts a team must implement, and the checks that show each part works.

## 1. Purpose and scope

A client agent uses the engine to build an app on a user’s behalf. The agent describes a problem, the actions the app must support, and examples of success. The engine asks about missing decisions, builds the app, and tests it. A passing build gives the client a revision it can deploy. A user can then open the app between conversations. An authorized agent can use its declared operations.

The first apps keep structured records for one user. An app can offer a browser interface, operations for agents, or both. The client can specify a layout, a theme, or an exact visual requirement. It can also delegate those choices to the engine.

The public contract covers what the client can ask for and what it can observe. The engine selects a compatible database, renderer, language, and deployment method. The same contract applies to the open-source, self-hosted edition and the paid hosted edition.

## 2. System context and ownership

```mermaid
flowchart LR
    accTitle: Who builds and who uses an app
    accDescr: A user delegates a goal to a client agent. The agent requests a build from the engine. The engine deploys the app. The user and agent can then use it.
    U["User"] -->|Goal and authority| C["Client Agent"]
    C <-->|Build requests, answers, app calls| E["Agent App Engine"]
    O["Operator"] -->|Targets, worker access, budgets| E
    E -->|Deploy tested revision| A["Running App"]
    E <-->|Declared app operations| A
    U -->|Use browser interface| A
```

The **user** owns the app and its records. The **client agent** decides whether an app would help. It acts within the authority the user gives it. An authoring skill can help the agent draft the spec. The agent can delegate the build conversation to a subagent and continue its own conversation with the user.

The **engine** owns the build record, tests, and deployment process. The **operator** runs the engine and configures available targets, worker access, and budgets. Authority to build or deploy an app is separate from authority to read or write its records.

| Term | Meaning |
| --- | --- |
| Build | One recorded attempt to produce a tested revision from a submission. Its build ID survives a client disconnect. |
| Package | The runnable files and runtime assets that the engine tests together. |
| Revision | A published result that identifies the exact passing package and its evidence. A base revision is the starting point for a change. |
| Deployment | An instance of an app with a stable app ID, a live revision, and its own durable data. It can outlive several revisions. |

## 3. One request from start to finish

In this example, a user wants to save short notes from a browser and read them from chat. The client agent asks for **Scratchpad**, with a text field, a Save button, and a note list. It gives a concrete example. Save “Buy milk,” restart the app, and the list should still contain that note.

```mermaid
sequenceDiagram
    accTitle: Scratchpad build and first update
    accDescr: The client submits a spec, answers a question, deploys a passing revision, and requests a style change against that revision.
    participant C as Client Agent
    participant E as Engine
    participant A as Scratchpad
    C->>E: Submit spec
    E-->>C: Build B1
    C->>E: Inspect B1
    E-->>C: Q1. What should Save do with spaces only?
    C->>E: Answer Q1. Show an error and save nothing.
    C->>E: Inspect B1 after verification
    E-->>C: Passing revision R1 and evidence
    C->>E: Deploy R1 as Scratchpad
    E->>A: Start R1 with empty app data
    Note over A: User saves Buy milk in the browser
    C->>E: Request a green Save button based on R1
    E-->>C: Build B2
    C->>E: Inspect B2 after verification
    E-->>C: Passing revision R2
    C->>E: Deploy R2 if R1 is still live
    E->>A: Start R2 with existing notes
```

The update passes if the button is green and the agent can still read the user’s note. Test notes must stay in the test environment.

## 4. Public service contract

The table describes operations in protocol-independent terms. A *surface* is an interface through which a person or agent can use the app. A read operation and a write operation can require different permissions.

| Operation | Input | Result or failure |
| --- | --- | --- |
| Submit a build | Spec, optional format and version, optional base revision, request ID for safe retry | Return a build ID after input validation. For an invalid spec, report the location and reason before recording a build or calling a model. |
| Inspect a build | Build ID | Return state and stage. Include any pending question, failure diagnostic, or published revision and test results. An authorized caller can retrieve the source spec. |
| Answer a question | Build ID, question ID, answer | Record the answer and resume that build. Repeating the same answer is safe. Report a conflict for a different answer to a closed question. |
| Deploy a revision | App ID, passing revision ID, expected live revision for an update | Return the live revision, readiness, and available surfaces. Report a conflict if the expected revision is stale. |
| Find or describe an app | List request or app ID | Return app identity, availability, live revision, and declared surfaces. Describe live operations, their input and result shapes, and their read or write effects. |
| Use an app operation | App ID, operation, arguments, and a request ID for a write | Check the caller’s authority and the current operation contract. Return the app’s result or a diagnostic. |

**Retry rule.** The client assigns a request ID. The engine assigns a build ID. If the client retries the same submission with the same request ID, it receives the original build ID. Reuse of the request ID with different input returns a conflict. For an app write, the app records the request ID and result in the same transaction as the data change. A repeat of that write returns the stored result. A different write needs a fresh ID.

**Clarification rule.** Ask when two reasonable interpretations produce different observable results. Include a concrete example. The client can answer from delegated authority or consult the user. It can disconnect and return to the same build to answer. When the engine understands the requirement but lacks a capability, it reports that gap.

```mermaid
stateDiagram-v2
    accTitle: Build lifecycle after input validation
    accDescr: An accepted build can wait for an answer and resume on the same ID. Passing checks publish a revision. Failure ends the build with diagnostics.
    [*] --> Accepted
    Accepted --> Working
    Working --> Waiting: Needs clarification
    Waiting --> Working: Answer recorded
    Working --> Passed: Verified revision published
    Working --> Failed: Build cannot complete
    Passed --> [*]
    Failed --> [*]
```

A disconnect ends the client call. Work can continue, and the client can inspect the build later. If a service restart interrupts work that cannot safely resume, inspection returns an interruption diagnostic. Deployment has its own outcome. A failed deployment leaves the passing build available for inspection or a safe retry.

## 5. Specification and artifact model

An **artifact** is a saved output of a step. A **digest** is a hash of its contents. The engine uses a digest to identify a stored version and check that its contents still match.

### Requirements formats

The service advertises the formats and versions it accepts. Preserve the submitted document as received. A format adapter validates its structure and maps it to a **canonical requirements model**, a common representation for all supported formats. Give each requirement and example a stable ID and a reference to its source. Record the format and adapter version. Report an explicit constraint the adapter cannot represent.

Retain the answers to questions with their build. The **accepted requirements** are the normalized requirements plus the decisions needed for this build. If a later question changes an expected outcome, version the accepted requirements and derive checks for that version before implementation continues.

| Domain spec | What it defines for Scratchpad |
| --- | --- |
| Data | A note has a generated ID and nonblank text. Notes persist across restarts and compatible updates. |
| Behavior and operations | `saveNote(text)` trims the input and rejects a blank result before writing. `listNotes()` returns note IDs and text. |
| User interface (UI) | Save passes the field value to `saveNote`. Success refreshes the history. Failure displays an error beside the field. Opening the app loads `listNotes`. |
| Design | Save uses a named style, `primaryAction`. The style defines the accent color and text treatment. The update changes the accent. |

Specialists author the applicable domain specs as declarative JSON. JSON Schema validates their structure on receipt. TypeScript types derived from those schemas help developers check the composer code. An app with only agent operations can omit the UI and design specs.

### Specification integration

The **Spec Composer** acts as a linker. It resolves the IDs in each artifact and records the connections in a **typed dependency graph**. The arrow labels say how one definition uses another.

```mermaid
flowchart LR
    accTitle: Dependencies for the Scratchpad screen
    accDescr: Save invokes a write operation and uses a named style. History invokes a read operation. Both operations refer to the same note field.
    Save["Save button"] -->|invokes| Write["saveNote"]
    Save -->|uses style| Style["primaryAction"]
    History["History list"] -->|loads| Read["listNotes"]
    Write -->|writes| Field["Note.text"]
    Read -->|reads| Field
```

The **specification baseline** is a manifest that pins the reviewed domain artifacts by digest. The Spec Coordinator checks the linked behavior against accepted scenarios. A style-only revision can reuse the data and operation artifacts by digest. A change to `Note.text` requires the planner to follow the links back to its readers and writers.

| Record | Producer | Retained for |
| --- | --- | --- |
| Original submission, accepted requirements, answers | Build Service and Requirements Format Adapter | Inspection, clarification history, and traceability to what the client requested |
| Domain artifacts, graph, approved baseline | Domain Spec Author, Spec Composer, Spec Coordinator | Implementation, review, and change planning |
| Frozen checks and expected outcomes | Acceptance Planner | Independent verification of each candidate against the same accepted requirements |
| Source, package digest, actual results | Package Builder, Packager, Package Verifier | Repair, publication, and proof of which package was tested |
| Revision record | Revision Store | Parent revision, baseline, target, source, package, evidence, and the model, skill, and tool versions used |
| Live deployment record | Deployment Service | App ID, committed revision, and recovery of the correct app data |

## 6. Logical architecture

Each box names a logical component. One process can implement several components. The Build Service sends the accepted requirements down two independent paths. One produces the specification baseline. The other defines how to test the result.

```mermaid
flowchart TD
    accTitle: Requirements, specification review, and acceptance planning
    accDescr: The build service sends accepted requirements to the spec authors and independent acceptance planner. The coordinator can return a conflict or ask the client for clarification.
    A["Protocol Adapter"] <-->|Request, status, question, answer| B["Build Service"]
    B <-->|Source and normalized requirements| F["Requirements Format Adapter"]
    B -->|Accepted requirements| D["Domain Spec Author"]
    B -->|Accepted requirements| E["Acceptance Planner"]
    D -->|Domain artifacts| C["Spec Composer"]
    C -->|Graph or diagnostics| S["Spec Coordinator"]
    S -->|Correction| D
    S -.->|Unresolved intent| B
    S -->|Approved baseline| T["Target Selector"]
```

The next diagram shows where a package becomes a revision. The Build Planner also reads the base revision on an update. The Deployment Service receives a separate request from the Protocol Adapter.

```mermaid
flowchart TD
    accTitle: Package verification, publication, and deployment
    accDescr: The verifier tests the packaged candidate against frozen checks. Only a passing package enters the revision store. Verification and deployment use the same app launcher with different data.
    T["Target Selector"] -->|Baseline and target| P["Build Planner"]
    P -->|Affected work| B["Package Builder"]
    B -->|Source| K["Packager"]
    K -->|Candidate package| V["Package Verifier"]
    E["Acceptance Planner"] -->|Frozen checks| V
    V -->|Repair diagnostics| B
    V -->|Passing package and evidence| R["Revision Store"]
    R -->|Tested revision| G["Deployment Service"]
    G -->|Apply package| Y["Deployment Adapter"]
    V -->|Test data| L["App Launcher"]
    Y -->|App data| L
```

The engine also selects where to run the app and where to run the agents that build it. Section 8 shows those selections and the components they affect.

## 7. Component contracts

Each row defines a handoff and a check that an implementation team can run. A diagnostic should identify the failed requirement or operation, the expected result, and the observed problem. Keep validation, packaging, app startup, verification, and deployment callable as separate operations. The workflow and local commands should call the same implementations.

### Intake and design

| Component | Input → output | Contract check |
| --- | --- | --- |
| Protocol Adapter | Protocol message → authenticated core request → protocol reply | Disconnect after submission. Inspect the same build through a new connection with the same authority. |
| Build Service | Submission or answer → durable build record and status | Submit the same request concurrently. Both callers receive one build ID. A conflicting payload returns a conflict. |
| Requirements Format Adapter | Document and format version → normalized requirements and source references | Express the same rule in two supported formats. Compare the normalized behavior. An unsupported construct produces a source diagnostic. |
| Domain Spec Author | Accepted requirements, domain, applicable base artifact → versioned domain spec | Change only the accent. The new design spec preserves the existing style ID. |
| Spec Composer | Domain specs with stable IDs → dependency graph or diagnostics | Misspell `saveNote` on the button. Report the broken reference at the binding. Also check types, required inputs, and reachability from declared entry points. An agent-callable operation can be an entry point itself. |
| Spec Coordinator | Linked specs, diagnostics, and scenarios → approved baseline, correction, or client question | The form displays a success message for a blank note, although the operation rejects it. Return the conflict to the UI specialist. If the behavior is unspecified and material, ask the client. |
| Acceptance Planner | Accepted requirements and applicable base checks → frozen executable check plan | Every promised scenario maps to an observable result. Return a question for a missing expectation and a diagnostic for an unsupported test action. |

### Build and release

| Component | Input → output | Contract check |
| --- | --- | --- |
| Target Selector | Baseline, available targets, and policy → pinned target or capability gap | If every target fails a required capability, identify it. A change in price alone keeps the existing target for a style revision. |
| Build Planner | Baseline, graph, selected target, and base revision → affected tasks and reusable artifacts | A changed accent schedules affected UI work and package verification. It reuses compatible storage artifacts. |
| Package Builder | Scoped task, base source, and diagnostics → candidate source or build failure | Repair the requested behavior within the attempt budget. Restrict workspace access to the assigned inputs and source. |
| Packager | Candidate source and pinned runtime assets → runnable snapshot and digest | Identify every file needed to start the package. Exclude user records, test records, and worker credentials. |
| Package Verifier | Candidate snapshot, frozen checks, and applicable base package → observations and verdict | Detect a candidate that displays an error yet writes a blank note. Reject a snapshot whose contents change during verification. |
| Revision Store | Passing snapshot and evidence → immutable revision ID | After a service restart, retrieving the revision yields the package digest that passed and the corresponding evidence. Publish the package identity and evidence together. |

### App runtime and deployment

| Component | Input → output | Contract check |
| --- | --- | --- |
| Deployment Service | Authorized deployment request and current app state → committed live revision or diagnostic | Check the expected base under a per-app guard. A concurrent stale update leaves the newer revision live. For app use, hold the selected live revision stable during operation discovery and dispatch. |
| Deployment Adapter | Verified package, target environment, and app data → readiness or recovery result | If startup fails after a migration, restore the prior data and report whether the prior revision is available. |
| App Launcher | Exact package, data environment, and runtime settings → running handle, readiness, and shutdown | Stop and restart the same package against the same data. Verification can instead supply a fresh, isolated environment. |
| Data Backend | Declared operations and migrations → durable records and results | Lose the reply to a successful write, then retry it. The app returns the original result and stores one note. |
| UI Renderer | UI spec, design spec, and operation bindings → interactive surface and calls | Enter spaces and select Save. The field shows an error and the list has the same entries as before. |
| Language Runtime | Pinned runtime and generated code → running operations or startup error | A missing required runtime asset prevents readiness and identifies the missing asset. |

### Factory execution

| Component | Input → output | Contract check |
| --- | --- | --- |
| Worker Router | Role, task, available runners, and operator policy → compatible runner, provider, model, and budget | Route the author and reviewer to different configured providers. Report a capability gap when a role has no eligible configuration. |
| Worker Runner | Scoped task and execution settings → artifacts, status, or diagnostic | Interrupt a task before it returns its result. Record the interruption. An authorized retry cannot publish a second result for the same completed task. |
| Model Provider Adapter | Model request, allowed tools, limits, and authorized credential → response or provider error | Report an unsupported feature or exhausted budget to the runner. Keep credentials out of prompts, artifacts, and diagnostics. |

## 8. Implementation choices and operating modes

The engine makes two independent choices. **App target selection** filters supported combinations by required capabilities, then ranks eligible targets by cost, tier, and performance commitments. **Worker routing** selects how to run each factory task. A change in the author’s model can leave the app target intact.

```mermaid
flowchart LR
    accTitle: App target selection and worker routing
    accDescr: The target selector chooses app components that work together. The worker router independently selects where each factory task runs and which model handles it.
    subgraph app["App target"]
        T["Target Selector"] --> D["Data Backend"]
        T --> U["UI Renderer"]
        T --> L["Language Runtime"]
        T --> P["Packager"]
        T --> A["Deployment Adapter"]
    end
    subgraph worker["Factory task"]
        W["Worker Router"] --> R["Worker Runner"]
        W --> M["Model Provider Adapter"]
        R -->|Model request| M
    end
```

These are candidate implementations. To offer one, the team must show that it passes the component’s contract checks.

| Component | Candidate implementations |
| --- | --- |
| Protocol Adapter | Model Context Protocol (MCP) or Agent2Agent (A2A). Either adapter can expose the same build conversation. |
| Requirements Format Adapter | OpenSpec Markdown or a project-defined requirements format. Each adapter maps its source format to the same requirements model. |
| Domain Spec Author and Package Builder | One worker can perform both roles in separate tasks. Specialist workers can each own a domain or implementation task. |
| Data Backend | PocketBase with storage per app, or PostgreSQL with isolation between apps in a shared database. |
| UI Renderer | Server-rendered HTML with HTMX, or an A2UI or json-render implementation with a component catalog. |
| Language Runtime | A JavaScript runtime for generated hooks, or a Python runtime for a generated service. |
| Packager | A runnable bundle or a container image. Each format must identify the exact package that passed verification. |
| Deployment Adapter | Start the bundle as a local process or deploy the image to a container host. Both must attach the correct app data. |
| Worker Runner | A local process, a managed worker, or a paired worker on the user’s computer. A runner can invoke a coding tool such as Codex CLI or Claude Code CLI. |
| Model Provider Adapter | A provider’s native API or an OpenAI-compatible endpoint. The operator can configure a different provider and model for each role. |

An app must expose at least one declared surface. Its surface can differ from the protocol used to commission it. Renderer-specific requirements can limit eligible targets. Test each advertised target as a complete combination before offering it to clients.

**Self-hosted mode.** The operator runs the engine and controls its workers, credentials, storage, and approved targets. **Paid hosted mode.** The service operates the same core and adds tenant isolation, account limits, billing, and deployment infrastructure. A hosted account could pair a worker on the user’s computer. The worker would pull assigned jobs and authenticate locally. Check each provider’s permitted integration and billing method before offering subscription-backed execution. [Codex plan access](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) · [Claude Code integration terms](https://code.claude.com/docs/en/legal-and-compliance)

## 9. Verification and recovery

Use a scripted builder for repeatable failures. Use a generated package to verify the complete workflow. The same frozen plan applies to every repair attempt for a given set of accepted requirements. Give the builder the requirements and observed failures. Keep test fixtures that contain a known solution and writable copies of the acceptance checks outside its workspace.

| Gate | Scratchpad test | Required outcome |
| --- | --- | --- |
| Schema and composition | The Save binding passes a string. Change the operation to require a folder ID as well. | Each artifact can be valid alone. Composition identifies the missing input before implementation. |
| Running package | Save “Buy milk,” restart, then submit spaces only. Inspect the list through the browser and the agent operation. | Both surfaces return one original note. The blank submission shows an error and adds zero records. |
| Revision update | Create a note under the base package on disposable data. Apply the green-button revision to that data. | The revised app shows the required accent, meets any specified contrast requirement, and returns the base record exactly once. |
| Release integrity | Change a package file after a pass and request deployment. | The digest check rejects the package before startup. The revision continues to identify the snapshot that passed. |

**Recovery follows the last committed revision.** A deployment can fail even after a successful build. Serialize updates for the same app. Confirm the expected base and package digest before touching live data. Keep a recoverable copy or equivalent checkpoint before a migration.

```mermaid
flowchart TD
    accTitle: Recovering an app update
    accDescr: When the base and digest match, preserve the old data and start the candidate. Commit only after readiness. On failure, recover the previous revision and data.
    C["Check expected base and package digest"] -->|Match| P["Preserve prior data"]
    C -->|Mismatch| X["Return conflict or diagnostic"]
    P --> S["Apply update and start candidate"]
    S -->|Ready| R["Commit live revision"]
    S -->|Failure| U["Restore prior revision and data"]
    U --> D["Report recovery and availability"]
```

After interruption, inspect the durable deployment record before starting either package. If the new revision committed, use its data. If the update is incomplete, recover the prior state. When process ownership is uncertain, block further updates and report what the operator must confirm. A deployment retry reuses the tested package and the app’s data. A fresh deployment starts empty.

## 10. Delivery sequence and open decisions

Start with one protocol, one requirements format, and one app target. The first three increments establish the build, deployment, and update contracts. Later increments exercise the same contracts with other implementations.

| Increment | Depends on | Deliverable and exit check | Decision to settle |
| --- | --- | --- | --- |
| 1. Build intake and clarification | None | Submit the Scratchpad spec and receive a build ID. Disconnect while the build waits for an answer. Reconnect, answer twice, and verify that work resumes once. | Choose the first protocol and format. Define caller authority, request IDs, and the question and answer payloads. |
| 2. First verified app | 1 | Compose the four Scratchpad specs and freeze the acceptance checks. Generate the app, test the package, and publish the passing revision. Deploy it, save a note in the browser, and read it through an agent operation after restart. | Choose the first app target and worker. Define the domain schemas, package format, and evidence needed to publish. |
| 3. Updates over saved data | 2 | Request a green Save button. Show which artifacts the build reuses. Deploy the update and read the original note. Force a failed update and recover the prior revision and records. | Define change requests, dependency checks, and the recovery point for deployment. |
| 4. Configurable workers | 2 | Two roles use different providers in one build. Interrupt a worker, recover the task, and verify the resulting package. | Define task inputs and outputs, capability declarations, retry limits, and budgets. |
| 5. Second renderer | 3 | Build Scratchpad with two renderers. Both pass the same interaction and accessibility checks. | Choose the second renderer and the visual requirements both must honor. |
| 6. Self-hosted release and hosted pilot | 3 and 4 | An independent operator runs the engine. A hosted client completes the same build with a managed worker, then with a paired worker. | Define tenant isolation, worker pairing, charging, and permitted provider credentials. |
| 7. Second data backend and deployment target | 6 | Deploy two apps on a shared database. Verify isolation, write retries, restart, upgrade, and recovery from a failed update. | Choose the isolation boundary, supported migrations, and recovery mechanism for the hosted target. |
