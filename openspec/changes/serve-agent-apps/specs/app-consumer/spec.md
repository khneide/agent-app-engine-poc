## ADDED Requirements

### Requirement: Choose when to create an app
The consumer SHALL include a skill that considers the user's intent, the value of a durable or independently usable tool, and the capabilities of relevant existing apps. It SHALL distinguish suggesting an app from acting on a request or delegation to create one.

#### Scenario: A direct answer completes the task
- **WHEN** the user asks how many pages per day it takes to finish 180 pages in six days
- **THEN** the agent answers 30 and makes no build or deployment call

#### Scenario: A recurring problem suggests an app
- **GIVEN** the user describes repeatedly losing structured records across conversations and has not delegated creation
- **WHEN** the agent identifies a useful tracking app
- **THEN** it explains the concrete benefit without submitting a build

#### Scenario: A deployed app already provides the requested behavior
- **GIVEN** an existing app has a declared write operation matching the user's request
- **WHEN** the user asks the agent to record another entry there
- **THEN** the agent discovers and uses that operation on the existing app without submitting a build

#### Scenario: The user requests a new durable capability
- **GIVEN** the user asks the agent to build a log that they can query in later conversations and no suitable app exists
- **WHEN** the desired operations and outcomes are clear
- **THEN** the agent submits a spec for a new app without requiring the user to write the OpenSpec or provide tests

### Requirement: Show the current surface of a deployed app
The skill SHALL guide the agent to check the app's current availability and surfaces. It SHALL use the explicitly returned browser URL for a ready app, or use the app's live read operations to show records in chat when its only surface is MCP.

#### Scenario: Provide the live browser link
- **GIVEN** the current description or successful deployment of a ready app includes a browser URL
- **WHEN** the user asks to open the app or get its URL
- **THEN** the agent provides that exact URL
- **AND** the agent refreshes the description when the user asks again after the service restarts

#### Scenario: Show the live records of an MCP-only app
- **GIVEN** a ready app declares only MCP and exposes a read for the requested records
- **WHEN** the user asks to see the app or its records
- **THEN** the agent calls the read and presents the current result in chat
- **AND** it explains how the user can use the app through chat

#### Scenario: An app is temporarily unavailable
- **GIVEN** the current description reports an app as unavailable
- **WHEN** the user asks to open the app
- **THEN** the agent reports the diagnostic and retains the app's identity for retry

#### Scenario: Add a browser page to an MCP-only app
- **GIVEN** an MCP-only app already contains user records
- **WHEN** the user requests a browser page for the same app
- **THEN** the agent submits a revision using that app's live base and specifies what the browser shows for a record from the base
- **AND** if the revision passes and deployment is in scope, the agent deploys it to the existing app ID

### Requirement: Specify observable behavior from the user's workflow
The skill SHALL guide the agent to write a complete, strict OpenSpec with observable examples for the requested surfaces. It SHALL resolve material ambiguity before submission from context or one focused question at a time. Each promised chat action SHALL have a discoverable operation with inputs, effect, and observable result. A revision SHALL use the deployed revision's accepted spec and preserve unaffected requirement and scenario blocks verbatim.

#### Scenario: Two possible counting rules give different answers
- **GIVEN** the user requests an annual reading total and has left the treatment of rereads unclear
- **WHEN** the agent asks how two completions of one title should count before submitting a build and the user says two
- **THEN** the spec describes a write to record each completion and a read that returns 2 for those two completions in the same year
- **AND** a fresh consumer can rehearse both actions from the specified operations and example results

#### Scenario: A change applies to data already in use
- **GIVEN** the user requests a new behavior in an existing app and its live operations do not provide it
- **WHEN** the agent prepares the revision
- **THEN** it retrieves the deployed revision's accepted spec and uses that revision ID as the base
- **AND** the spec includes an observable example of the changed behavior on a record created under the base

#### Scenario: A new capability leaves existing requirements intact
- **GIVEN** the requested new capability leaves every existing requirement intact
- **WHEN** the agent submits through a gateway that advertises `appendToBase`
- **THEN** it submits the live base revision ID and only new requirement blocks with optional Purpose prose
- **AND** on an older gateway it sends a complete spec with the unaffected requirement and scenario blocks copied verbatim

#### Scenario: A revision changes an existing expectation
- **GIVEN** the user asks to change a behavior covered by an existing requirement or scenario
- **WHEN** the agent prepares the revision from the accepted spec
- **THEN** it submits a complete revised spec with the affected blocks edited for the requested behavior and the unrelated blocks copied verbatim

#### Scenario: A browser request leaves the palette open
- **GIVEN** the user asks for a swatch listing with each ink name in its saved family's color
- **WHEN** the agent authors the revision
- **THEN** the new requirement describes the listing and its family-colored names
- **AND** a scenario checks separate rows for two prior swatches with the same name and different families
- **AND** the builder can choose the rest of the palette and how to render unrecognized families

#### Scenario: A draft requirement body exceeds the strict validation limit
- **GIVEN** a new or edited requirement body is longer than 500 characters
- **WHEN** the agent reviews the draft for strict OpenSpec submission
- **THEN** it shortens the body by moving examples into scenarios or splitting distinct behaviors into requirements

### Requirement: Recover a build submission using the configured tool
The skill SHALL distinguish local call validation from engine diagnostics. A retry of the same intended submission SHALL use the configured MCP tool, the same spec and base revision, if any, and the same request ID.

#### Scenario: The client rejects malformed call JSON
- **GIVEN** the client rejects a malformed tool-call wrapper before invoking the engine
- **WHEN** the agent handles the local diagnostic
- **THEN** it corrects the call structure against the advertised schema and retries the same intended submission through the configured MCP tool

#### Scenario: The build submission reply is lost after acceptance
- **GIVEN** the engine accepted a submission and the agent has no reply
- **WHEN** the agent retries with the same request ID and identical inputs
- **THEN** it uses the recovered build ID to inspect the original build

### Requirement: Report evidence from the deployed revision
The skill SHALL guide the agent to report build status and the outcomes it observes on the deployed revision. It SHALL check requested visual behavior in a browser when possible and disclose gaps. It SHALL use successful live reads to check known records from the base when feasible and keep verification read-only unless the user requests a live write.

#### Scenario: A visual revision renders records saved under the base
- **GIVEN** a passing swatch revision is deployed over an app with saved records and the agent has browser tooling
- **WHEN** the agent verifies the requested family-colored list
- **THEN** it checks visible row pairings, the requested order, and computed text colors at the deployed URL
- **AND** a successful live read confirms which base-created records are still available
- **AND** it reports the build result and the live observations without writing sample records

#### Scenario: The page source is available when browser tooling is unavailable
- **GIVEN** a build passed, its deployed page returns HTML with inline styles, and the agent cannot inspect the rendered page
- **WHEN** the agent reports the result
- **THEN** it reports the successful fetch and identifies the visible outcomes it could not verify

#### Scenario: A live read is rejected before invocation
- **GIVEN** the tool rejects the agent's attempt to read a newly deployed log before calling the app
- **WHEN** the agent checks whether the live log is empty
- **THEN** it corrects the call and reports the actual result if a retry succeeds
- **AND** if the call remains blocked, it reports that the live result is unverified

#### Scenario: The user requests a build only
- **GIVEN** the user requested a revision and asked to leave it undeployed
- **WHEN** the build passes
- **THEN** the agent reports the passing build and its revision without deploying it or claiming live observations

### Requirement: Report build failures from observed evidence
The skill SHALL guide the agent to report the failed stage and observations from build inspection. Causal claims SHALL be supported by the diagnostic evidence. Planner, provider, and candidate failures SHALL preserve a valid, clear spec.

#### Scenario: A candidate list returns one of two expected records
- **GIVEN** a valid spec expects both records in order and a candidate list assertion observes one item and a different first item
- **WHEN** the user asks the agent to inspect the failed build
- **THEN** the agent reports the build ID, verification stage, source operation, and expected and observed list behavior without inferring a write or storage failure
- **AND** the agent makes no new submission or deployment

#### Scenario: The user requests a fresh attempt after a failed build
- **GIVEN** a failed build has a valid, clear accepted spec
- **WHEN** the user requests a new attempt of the same build
- **THEN** the agent submits the exact accepted spec and original base revision, if any, with a new request ID
- **AND** if that submission reply is lost, replay uses the same ID and identical inputs

### Requirement: Install the skill alongside the app service
The consumer skill SHALL be available as a portable ChatGPT package, with an option to reference one registered private MCP connection. For the live milestone trials, Hermes SHALL use that same skill with one direct loopback connection to the app service.

#### Scenario: Package a private connection for ChatGPT
- **GIVEN** a registered ChatGPT app for the private gateway
- **WHEN** the operator packages the skill with that app's registered ID
- **THEN** the local plugin contains the skill and its examples and references that single app

#### Scenario: An ordinary request activates the skill in a new conversation
- **GIVEN** a fresh Hermes profile has the skill installed and one connection to the app service
- **WHEN** the user requests an app with concrete behavior in a fresh conversation
- **THEN** the agent loads the skill without an explicit mention and uses the gateway to request the build
