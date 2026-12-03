## ADDED Requirements

### Requirement: Generate a candidate from an accepted specification
The service SHALL validate a generation request before model work, retain the accepted specification, and give the builder an initially empty app source directory. The service SHALL provide the declared stack guidance and package contract and keep the reference implementation and independent acceptance runner inaccessible to the builder.

#### Scenario: Reject invalid input before planning
- **WHEN** a caller requests generation from a document that fails strict OpenSpec validation
- **THEN** the caller receives the validator's diagnostics
- **AND** the builder is never invoked
- **AND** the independent runner is never started

#### Scenario: Plan and implement an initial package
- **GIVEN** a valid client specification and an independent runner
- **WHEN** the caller requests generation without supplying a prepared candidate
- **THEN** the builder plans and writes the app using the accepted inputs and a fresh workspace
- **AND** the service exercises the generated candidate with the supplied runner and disposable app data

#### Scenario: A coding stage reaches its model output limit
- **GIVEN** the builder has written source during implementation or repair
- **WHEN** the model reports that it reached its output limit before submitting the candidate
- **THEN** the service snapshots the written source and proceeds to independent verification
- **AND** the service publishes the verified snapshot only if all checks pass

#### Scenario: Use the configured model provider
- **GIVEN** the operator selects a provider, model, and inference settings
- **WHEN** the builder requests a plan or source edits
- **THEN** the request uses that model and the configured settings
- **AND** the build record identifies the selected model without saving its credentials

#### Scenario: Generated code runs with only its runtime inputs
- **WHEN** the independent runner starts a generated candidate
- **THEN** the candidate can read its package and write to its disposable data directory
- **AND** the reference, runner, build records, live app data, and model credentials remain outside its access

#### Scenario: An observable behavior needs clarification
- **WHEN** the builder identifies a question whose answer changes the requested behavior
- **THEN** the caller receives the question and the build ID
- **AND** the build supplies no deployable revision

### Requirement: Repair a generated candidate within a finite limit
The service SHALL enforce a finite repair limit per build. For a repairable acceptance failure it SHALL give the builder the failing check, the available expected and observed results, and relevant logs. Each repaired candidate SHALL undergo the complete independent verification before publication.

#### Scenario: A repair passes verification
- **GIVEN** the initial candidate failed a check and one repair is available
- **WHEN** the builder uses the diagnostic to produce a second candidate
- **THEN** the same runner checks the entire second candidate with fresh data
- **AND** a passing result publishes the exact verified second package
- **AND** the build retains both attempt results under its original ID

#### Scenario: The final allowed attempt fails
- **GIVEN** a caller permits one repair and both the initial and repaired candidates fail
- **WHEN** the second verification finishes
- **THEN** the caller can inspect the failing check and diagnostic
- **AND** the service stops after those two attempts and supplies no revision

#### Scenario: A repair repeats a failing candidate
- **GIVEN** a repair leaves the candidate source unchanged or repeats a previous verification diagnostic
- **WHEN** another repair is available
- **THEN** the service tells the builder which evidence matched the preceding attempt
- **AND** the independent runner verifies the next candidate within the existing repair limit

#### Scenario: No repairs are requested
- **GIVEN** a caller permits zero repairs
- **WHEN** the initial candidate fails verification
- **THEN** the service retains that result and stops after the initial attempt

#### Scenario: The runner is unavailable
- **WHEN** the independent runner cannot be started
- **THEN** the service reports a verification infrastructure diagnostic
- **AND** the service stops without requesting a repair or publishing a revision

### Requirement: Inspect a generated build
The service SHALL link the accepted inputs, model and skill versions, design, implementation tasks, candidate sources, and verification results to the build ID as they become available. A passing build SHALL identify the verified package and its digest. A builder error SHALL leave an inspectable diagnostic.

#### Scenario: Retrieve a passing result in a fresh invocation
- **WHEN** the caller inspects a completed generated build by ID
- **THEN** the caller can retrieve the original spec, design, tasks, generated source, and results for each attempt
- **AND** the result identifies the model, skills, and passing revision
- **AND** the existing deployment operation can start that revision without invoking the builder

#### Scenario: The submitted file changes after acceptance
- **WHEN** the caller edits the original document after submitting it
- **THEN** the build retains the exact bytes accepted at submission
- **AND** the builder receives the retained document

#### Scenario: The model fails before producing a package
- **WHEN** the model call for an accepted build fails before a candidate is ready
- **THEN** the caller can inspect the build ID, failed stage, and actionable diagnostic
- **AND** the service publishes no revision
