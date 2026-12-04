## ADDED Requirements

### Requirement: Derive independent acceptance checks from the submitted spec
For a new public build the service SHALL require only the behavioral OpenSpec. After validation and before builder planning, it SHALL independently derive an executable assertion on the requested surface for each scenario. It SHALL retain the spec, scenario-to-check mapping, and frozen checks for every attempt.

#### Scenario: A caller requests a previously unseen app
- **GIVEN** a valid spec describing an unfamiliar structured-data app with concrete observable outcomes and declared operations
- **WHEN** the caller submits the spec without a template, runner, reference implementation, or app-specific service configuration
- **THEN** the service produces and records the checks and their identity before the builder starts
- **AND** a passing build identifies the exact tested package, check identity, and result for each scenario

#### Scenario: A required outcome is ambiguous
- **WHEN** an accepted scenario leaves its expected result ambiguous
- **THEN** the build reports `needs-clarification` with the scenario and the question before implementation
- **AND** the caller can submit a clarified spec as a new build while the original input and outcome remain inspectable

#### Scenario: Allow time for local oMLX verification planning
- **GIVEN** the operator selects oMLX and leaves the output-token, thinking, and time budgets unset
- **WHEN** the service starts verification planning
- **THEN** the planner allows one hour per model call and ninety minutes for the planning stage
- **AND** each call requests up to 32,768 output tokens and lets the model allocate them between reasoning and its response
- **AND** a correction call shares the remaining time for the planning stage
- **AND** the build records the effective output and time limits with the verification planner settings

#### Scenario: The verifier cannot exercise a requirement
- **WHEN** a scenario is clear but the verifier cannot exercise a required surface or express the assertion
- **THEN** the build reports the unsupported scenario and reason before invoking the builder
- **AND** the build publishes no revision

#### Scenario: A proposed plan omits a submitted scenario
- **WHEN** the verifier planner returns a plan that leaves a submitted scenario without an observable check
- **THEN** the service keeps the rejected draft with the build and prompts the verifier planner once for the missing check with the relevant acceptance context and retained check references
- **AND** the service preserves untouched entries when merging the correction and validates the complete plan
- **AND** if validation still fails, the build reports the remaining issues before opening a builder workspace or publishing a revision

#### Scenario: A candidate implements an operation with the wrong effect
- **GIVEN** a scenario requires a written record to appear exactly once after restart
- **WHEN** a candidate acknowledges the write but loses the record after restart
- **THEN** verification reports the scenario, expected result, and observed result from the running candidate
- **AND** a repair receives diagnostics and repeats the frozen checks with fresh disposable data
- **AND** the builder cannot edit the checks or publish a revision while a check fails

#### Scenario: A candidate read returns a truncated result
- **GIVEN** the verifier observes two successful writes before an MCP listing assertion fails
- **WHEN** the listing returns one record and an expected item is missing or out of order
- **THEN** the failure identifies the listing call, the returned array's length, and a bounded preview
- **AND** the checker keeps the expected and observed assertion values and reuses its frozen check on repair

#### Scenario: An MCP tool has no declared effect
- **GIVEN** frozen acceptance checks exercise an MCP endpoint
- **WHEN** the package advertises an operation without a read or write declaration
- **THEN** verification identifies the operation and withholds the revision

#### Scenario: A candidate write has no transactional replay
- **GIVEN** frozen acceptance checks exercise an MCP write
- **WHEN** the tool lacks a replay declaration, fails to return its receipt, or returns a different outcome on retry
- **THEN** verification identifies the failing operation and withholds the revision
- **AND** a missing replay declaration diagnostic tells the builder which annotation and receipt helper the operation needs
- **AND** a passing check observes an applied write and its exact replay on the disposable app data

### Requirement: Verify revised behavior against data created by the base
For an update the service SHALL accept the complete revised OpenSpec and the base revision ID. It SHALL derive checks from the revised spec and the retained base behavior. Verification SHALL exercise applicable earlier behavior and the requested change on records created by the base package. Explicitly changed behavior SHALL be evaluated against the revised expectation.

#### Scenario: The revision planner omits its upgrade transition
- **WHEN** the independent planner is asked to check a revision against a base package
- **THEN** a planned response requires at least one transition in its output schema
- **AND** a plan without a transition cannot reach the builder, while a clarification can still be reported

#### Scenario: A new operation works only on records created by the update
- **GIVEN** a revision adds an operation that the revised spec requires to work on existing records
- **WHEN** the candidate passes on a fresh install but fails that operation on a record written by the base in disposable storage
- **THEN** verification identifies the failing upgrade scenario and withholds the revision
- **AND** the live app continues serving its original records during the build

#### Scenario: A revised expectation explicitly replaces an earlier outcome
- **GIVEN** a revised spec changes one earlier outcome and keeps another
- **WHEN** the service freezes the update checks
- **THEN** the checks retain the unchanged expectation and record which revised scenario replaces the earlier outcome
- **AND** an upgrade assertion observes the candidate after startup with the base-written data
