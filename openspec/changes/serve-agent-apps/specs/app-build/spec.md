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

#### Scenario: The verifier cannot exercise a requirement
- **WHEN** a scenario is clear but the verifier cannot exercise a required surface or express the assertion
- **THEN** the build reports the unsupported scenario and reason and publishes no revision

#### Scenario: A candidate implements an operation with the wrong effect
- **GIVEN** a scenario requires a written record to appear exactly once after restart
- **WHEN** a candidate acknowledges the write but loses the record after restart
- **THEN** verification reports the scenario, expected result, and observed result from the running candidate
- **AND** a repair receives diagnostics and repeats the frozen checks with fresh disposable data
- **AND** the builder cannot edit the checks or publish a revision while a check fails

### Requirement: Verify revised behavior against data created by the base
For an update the service SHALL accept the complete revised OpenSpec and the base revision ID. It SHALL derive checks from the revised spec and the retained base behavior. Verification SHALL exercise applicable earlier behavior and the requested change on records created by the base package. Explicitly changed behavior SHALL be evaluated against the revised expectation.

#### Scenario: A new operation works only on records created by the update
- **GIVEN** a revision adds an operation that the revised spec requires to work on existing records
- **WHEN** the candidate passes on a fresh install but fails that operation on a record written by the base in disposable storage
- **THEN** verification identifies the failing upgrade scenario and withholds the revision
- **AND** the live app continues serving its original records during the build
