# App Build Specification

## Purpose

Define how the local engine accepts a client's behavior specification, builds and checks a package, and deploys a tested revision with durable application data.

## Requirements

### Requirement: Validate build input
The service SHALL validate the submitted app specification in strict OpenSpec mode before invoking a model. It SHALL return actionable validation diagnostics for invalid input and preserve the accepted specification for each valid build.

#### Scenario: Reject a document with an invalid requirement structure
- **GIVEN** the submitted document fails strict OpenSpec validation
- **WHEN** the caller requests a build
- **THEN** the service returns the validator's diagnostics
- **AND** the service rejects the submission before accessing the candidate or recording a build
- **AND** no model work is queued

### Requirement: Ask about contradictory name ordering before generation
Before generation, the service SHALL compare recognized alphabetical name sorting rules against concrete examples in the accepted spec, including scenarios with retained checks. It SHALL respect explicit direction and case rules and apply tie-breakers only within an identified group. A contradiction SHALL return `needs-clarification` with the scenario and a question identifying both orders.

#### Scenario: A group tie-break and its example disagree
- **GIVEN** an accepted requirement says records in the same group sort alphabetically by name
- **AND** a scenario expects one named record above an alphabetically earlier record in the same group
- **WHEN** the service begins verification planning
- **THEN** it asks which order to use and identifies the affected scenario and both expected positions
- **AND** the submitted spec remains available under the build ID
- **AND** no checks or builder workspace are created and no model is called

#### Scenario: An unchanged contradiction already has a frozen check
- **GIVEN** a published revision accepted before the contract check has a frozen check for a contradictory name order
- **WHEN** the caller submits a revision that preserves the contradictory requirement and scenario
- **THEN** the service asks about the contradiction before it can inherit the frozen check

#### Scenario: A corrected example preserves the separate group order
- **GIVEN** a corrected submission orders the named records alphabetically within their group
- **AND** a separate example orders records of different groups according to the specified group order
- **WHEN** the service begins verification planning
- **THEN** the examples are eligible for independent planning and the builder starts after the service freezes the validated checks

### Requirement: Preserve existing requirements in an additive revision
The service SHALL compose an additive revision from the named published base's accepted spec. It SHALL preserve existing requirement and scenario blocks byte for byte, append new and distinctly named requirement blocks within Requirements, and replace the Purpose prose if requested. It SHALL validate and retain the complete assembled spec through the normal submission path.

#### Scenario: An additive revision preserves quoted scenarios and inherits their checks
- **GIVEN** a published revision whose accepted requirement blocks contain quoted JSON and have frozen checks
- **WHEN** the caller adds a requirement with a scenario about data from that base and supplies replacement Purpose prose
- **THEN** the accepted spec contains the replacement Purpose, the original requirement blocks byte for byte, and the new requirement
- **AND** the independent planner receives the uncovered scenarios and compact references to inherited coverage
- **AND** verification runs the original checks and exercises the new behavior against data written under the base

#### Scenario: Additive input fails validation before planning
- **WHEN** the additive fragment introduces another section, repeats an existing requirement name, or creates a document that fails strict OpenSpec validation
- **THEN** the service returns an actionable diagnostic and assigns no build ID
- **AND** no model work is queued

### Requirement: Verify a candidate before publishing
The service SHALL check the candidate package against the build's acceptance checks using disposable data. A passing result SHALL identify the tested package revision and its results. A failed build SHALL return diagnostics.

#### Scenario: A successful build identifies the tested package
- **WHEN** all acceptance checks pass against a running candidate
- **THEN** the caller receives a revision identifier and the results for that build
- **AND** that revision identifies the stored package exercised by the acceptance runner

#### Scenario: The stored snapshot changes during verification
- **GIVEN** the snapshot's contents change while the acceptance runner is exercising it
- **WHEN** the runner reports success
- **THEN** the service records the change as a failed build and publishes no revision

#### Scenario: Implementation tasks finish but acceptance fails
- **GIVEN** the candidate returns a different result than an acceptance check expects
- **WHEN** the repair budget is exhausted
- **THEN** the caller receives the failing check and its diagnostic
- **AND** the failed candidate is ineligible for deployment

#### Scenario: A derived MCP result assertion fails on a truncated list
- **GIVEN** a frozen check exercises two successful writes and a read that should return both records
- **WHEN** the read returns one record and an assertion fails for a missing or incorrectly ordered item
- **THEN** verification preserves the assertion's expected and observed values and identifies the MCP call that supplied the result
- **AND** the diagnostic includes the returned array's length and a bounded preview for the repair
- **AND** the repaired candidate runs the same frozen check using fresh disposable data

#### Scenario: A repair receives bounded evidence for repeated failures
- **GIVEN** derived checks record repeated failures and distinct observations alongside successful steps
- **WHEN** the Mastra builder receives a repair request
- **THEN** the model receives the failed check count and bounded evidence for distinct failures, including their phase, scenario IDs, failing action, target, and available expected and observed values
- **AND** failures group only when their phase, target, and normalized diagnostic agree
- **AND** the prompt retains a sample of relevant setup and verified write replays where available
- **AND** full build inspection can still retrieve all original observations and logs

#### Scenario: A repair receives a failed script runner's diagnostic
- **GIVEN** verification records a script runner's failure with long output streams
- **WHEN** the Mastra builder receives the runner result for a repair
- **THEN** the model receives the recorded exit code, signal, and bounded excerpts of the available output
- **AND** previously recorded unchanged-source and repeated-diagnostic information reaches the model

#### Scenario: Inspect a failed build with large retained observations
- **GIVEN** multiple attempts produced large verification results for a build whose repair budget is exhausted
- **WHEN** a caller requests the MCP summary for that build
- **THEN** the service reports the build ID, failed stage, number of recorded attempts, total failed checks, and a bounded sample of failure diagnostics
- **AND** a sampled failed assertion includes its scenario, failing action, and bounded expected and observed values, with the source operation and array length when recorded
- **AND** a full inspection can still retrieve the complete build record with all attempts and observations

### Requirement: Measure model calls by build stage
The service SHALL retain per-call measurements for an accepted build's Mastra model calls. Full build inspection SHALL expose each call's stage, applicable attempt, provider, model, elapsed time, reasoning effort sent, available token counts, and outcome. Measurements SHALL exclude prompts, model-generated content, raw provider errors, and credentials.

#### Scenario: Concurrent builds retain independent model measurements
- **GIVEN** two accepted builds use the same Mastra agents concurrently
- **WHEN** one build passes after a verification plan correction and a candidate repair and the other build's correction exceeds its model deadline
- **THEN** the passing build retains its own successful verification planning, correction, design, implementation, and repair call measurements
- **AND** the failed build retains its own planning and correction measurements, with the deadline failure identified on the correction

#### Scenario: The provider rejects a model call
- **WHEN** a provider rejects an accepted build's model request
- **THEN** full inspection identifies the failed call and any available HTTP status without retaining the provider's error body

#### Scenario: The operator sets repair reasoning effort
- **GIVEN** an operator configures a reasoning effort for repair
- **WHEN** the builder plans, writes, and repairs a candidate
- **THEN** repair uses that effort while other stages use the global setting or provider default
- **AND** with the repair setting unset, all stages inherit the global setting or provider default

### Requirement: Correct rejected acceptance plans before generation
The service SHALL allow one correction within the original planning deadline, with scoped edits for safe targets and a full replacement otherwise. It SHALL distinguish unusable responses from request failures and deadlines. It SHALL retain admitted drafts and corrections privately and record only sanitized diagnostics for unusable responses. The service SHALL freeze only a validated plan. Valid clarification and unsupported outcomes SHALL remain terminal.

#### Scenario: Correct an incomplete revision plan under the accepted build ID
- **GIVEN** a revised submission rewords a checked base scenario and includes an upgrade scenario
- **WHEN** a draft covers the upgrade scenario but omits the reworded scenario
- **THEN** the independent planner receives the missing scenario's check target, diagnostic, required acceptance context, and a reference to the relevant retained base check
- **AND** the service keeps the existing upgrade transition out of the corrective request and preserves its entries when merging the new check
- **AND** if the merged plan passes validation, the service freezes its checks and continues under the original build ID with the same submitted specification and base revision
- **AND** the builder starts only after the checks are frozen

#### Scenario: Correct a malformed check while keeping valid entries
- **GIVEN** validation identifies a malformed entry in a section and the draft has valid checks for the same scenario or for other scenarios
- **WHEN** the planner supplies a scoped correction for that entry
- **THEN** the service merges it without changing the other entries or their order
- **AND** the service validates the complete merged plan before freezing it

#### Scenario: Correct a draft with no safe edit location
- **GIVEN** the validator finds a malformed top-level plan without an attributable scenario ID
- **WHEN** the service requests its one correction
- **THEN** the planner receives the complete planning context and rejected draft for a replacement
- **AND** the service validates the replacement within the remaining planning time

#### Scenario: A successful provider call returns an unusable planning response
- **GIVEN** the adapter successfully receives a reply with invalid JSON, a mismatched schema, or missing or truncated structured output
- **WHEN** the first attempt cannot yield a draft the service can validate
- **THEN** the service records a planning-response diagnostic and requests a complete replacement within the remaining planning deadline
- **AND** it retains the successful adapter measurement and saves only sanitized diagnostics for the unusable reply
- **AND** when the replacement is unusable, build inspection reports the correction stage and the specific response issue without freezing checks or opening a builder workspace

#### Scenario: A verification planning request fails or reaches its deadline
- **WHEN** the request fails at the provider or transport, or exceeds its deadline
- **THEN** the service reports a request or deadline diagnostic for the affected attempt without exposing provider error bodies
- **AND** the planning correction budget does not cause an additional request

#### Scenario: Exhaust the planning correction budget
- **GIVEN** the independent planner returns a draft that fails validation
- **WHEN** its corrective retry edits outside the permitted scope or leaves the plan invalid
- **THEN** the build fails during verification planning and reports the remaining issues
- **AND** the service freezes no checks, starts no builder, and publishes no revision

### Requirement: Plan uncovered acceptance behavior for a revision
The service SHALL determine revision coverage before invoking the planner. Reuse requires matching requirement and scenario text, compatible actions, and required observations. The planner SHALL receive uncovered scenarios, applicable earlier expectations, and upgrade context. The frozen plan SHALL combine retained and newly validated checks with a transition that writes through the base and observes the outcome through the candidate.

#### Scenario: A requirement contract changes while its scenario stays the same
- **GIVEN** an earlier frozen check and a current scenario with the same title and body
- **WHEN** the current requirement changes the behavioral contract above that scenario
- **THEN** the planner receives the scenario as uncovered
- **AND** the frozen revision continues to exercise earlier expectations unless the revised spec explicitly replaces them

#### Scenario: An earlier browser check lacks a recognized observation
- **GIVEN** a retained browser check asserts visible text for a scenario that requires an exact row count
- **WHEN** a revision preserves the scenario and its requirement
- **THEN** the planner receives the missing observation for that scenario
- **AND** verification runs both the retained text check and the check for the missing browser outcome

#### Scenario: A revision has no new ordinary behavior to check
- **GIVEN** retained checks cover all current scenarios
- **WHEN** the service plans verification for a revision
- **THEN** the planner receives the inherited coverage and a current scenario for an upgrade transition
- **AND** the service freezes the retained checks with a transition that writes data through the base and observes the outcome through the candidate

### Requirement: Observe explicit browser outcomes in derived checks
The service SHALL require assertions for recognized browser outcomes. Checks SHALL observe exact visible control text, computed colors of visible targets, and requested row counts and order. Checks SHALL select the unique row when the scenario identifies it by visible text. Unsupported observations SHALL produce an actionable diagnostic before the builder starts. Previously frozen checks SHALL remain executable.

#### Scenario: Visible text alone leaves browser outcomes unchecked
- **GIVEN** browser scenarios specify rendered RGB hex colors, associated values in ordered rows, and an empty listing
- **WHEN** both the initial and corrected drafts only assert that the names, values, or an empty-state message are visible
- **THEN** verification planning reports the affected scenarios and the missing color and row assertions
- **AND** the service starts no builder and publishes no revision

#### Scenario: The correct values are visible with faulty rendering
- **GIVEN** derived checks assert a visible name's computed color in its row and compare the ordered data rows
- **WHEN** the candidate renders the wrong color, moves a value to another row, or reverses the rows
- **THEN** verification records the browser observation and the unmet expectation
- **AND** the failed candidate is ineligible for deployment

#### Scenario: An empty browser listing contains zero data rows
- **GIVEN** a browser scenario requires no data rows
- **WHEN** the candidate renders an empty table or omits the table for the empty state as allowed by the check
- **THEN** the stored observation records zero data rows

#### Scenario: A populated listing prohibits placeholder content
- **GIVEN** a browser scenario expects a saved row and requires a visible label on its control
- **AND** the scenario prohibits placeholder text on any control or row
- **WHEN** the service derives and validates the browser check
- **THEN** the service can freeze a check that exercises the saved row and its label without requiring an empty listing

#### Scenario: A saved row specifies a visible control label and the background of a named visual
- **GIVEN** browser scenarios require exact visible button text and a visible named image with a computed background color in an identified saved row
- **WHEN** the drafted checks only activate the button by its accessible name or assert the color of neighboring text
- **THEN** planning requests a rendered-text assertion on the actual button and a computed background-color assertion on the named image in the identified row
- **AND** verification rejects a button with only an accessible label and a glyph, or an image that is missing, hidden, ambiguous, miscolored, or in another row

#### Scenario: A listing may show additional columns
- **GIVEN** a browser scenario specifies values that appear together in a fixed number and order of rows and permits additional columns
- **WHEN** the service derives and exercises the check
- **THEN** it compares specified values by their declared column headers or within each row when the spec leaves headers and positions open
- **AND** extra cells remain allowed while missing, extra, reordered, or incorrectly associated rows fail
- **AND** a missing or ambiguous selected header produces a diagnostic

#### Scenario: Verify a specified complete row
- **GIVEN** the client commits to the complete visible row contents or the check was frozen as a whole-row comparison
- **WHEN** the rendered row includes an extra cell
- **THEN** the complete row comparison fails

### Requirement: Observe unknown-identifier results in derived MCP checks
For recognized unknown-identifier scenarios, the service SHALL check not-found on the relevant MCP call. It SHALL require the declared representation and payload when supplied and accept recognized structured results or meaningful tool errors when the wire form is open. Successful MCP write responses SHALL still require receipts. Earlier frozen checks SHALL replay as written.

#### Scenario: A draft only expects a generic error for an unknown identifier
- **GIVEN** a scenario requires the MCP response to report not-found for an unknown identifier
- **WHEN** the initial draft expects a tool error without checking the reason
- **THEN** the correction identifies the affected scenario and requests a not-found assertion on the relevant call
- **AND** verification freezes the corrected checks only after validation

#### Scenario: The submitted spec leaves the wire representation open
- **GIVEN** a check calls an MCP operation for an unknown identifier
- **WHEN** the app returns a documented structured negative acknowledgement for that identifier or a tool error reporting a missing record
- **THEN** the check passes if the response meets any required write receipt checks
- **AND** an unrelated tool error, a response identifying a different record, or a transport or protocol failure fails

#### Scenario: The unknown identifier leaves existing records intact
- **GIVEN** an unknown-identifier scenario requires existing records to remain unchanged after the attempted removal
- **WHEN** a draft checks the not-found result without comparing the collection
- **THEN** planning requests before and after observations to verify that the attempted removal preserves the existing records

#### Scenario: The submitted spec declares how not-found is represented
- **GIVEN** the submitted spec supplies an exact error representation or structured result for an unknown identifier
- **WHEN** the app uses the other representation or changes the specified payload
- **THEN** verification reports the mismatch and fails the check

### Requirement: Observe collection changes in derived checks
The service SHALL verify recognized exact collection counts and compare observed records before and after a recognized removal. When a stable ID selects a record, checks SHALL compare the removed ID and the retained records. Required browser confirmation SHALL exercise activation and dismissal, and SHALL exercise acceptance unless the scenario only checks cancellation. Earlier frozen checks SHALL remain executable, and new revisions SHALL supplement missing observations.

#### Scenario: A deletion returns success but leaves both duplicates
- **GIVEN** the scenario creates two records with the same display values and distinct stable IDs
- **WHEN** the delete tool acknowledges the selected ID but a subsequent read still returns two records
- **THEN** verification reports the exact count mismatch and publishes no revision for that candidate
- **AND** the same frozen checks run again on disposable data when the candidate is repaired

#### Scenario: Deleting a different duplicate produces the requested count
- **WHEN** the candidate removes a different ID and the collection has the expected size
- **THEN** verification reports the expected and removed identities and rejects the candidate

#### Scenario: A browser delete changes the collection before acceptance
- **WHEN** activating the delete control or dismissing its confirmation changes the observed collection
- **THEN** verification reports the change at that stage and rejects the candidate
- **AND** a passing check observes that accepting the confirmation removes the selected row

#### Scenario: A confirmation check specifies the browser and MCP listing
- **GIVEN** a scenario requires confirmed removal to affect a browser listing and a specified MCP collection
- **WHEN** the service requests an initial plan or a scoped correction for the scenario
- **THEN** it supplies example steps showing independent reads on each surface before activation, while pending, after dismissal, and after acceptance
- **AND** a plan with only a final MCP read cannot freeze

#### Scenario: A scenario only observes a delete control label
- **GIVEN** the parent requirement also requires deletion to be confirmed
- **WHEN** the scenario views the delete control and checks its label
- **THEN** planning accepts the label assertion without requiring activation of the control

#### Scenario: A scenario only checks cancellation
- **WHEN** the scenario specifies that dismissing a confirmation preserves the collection
- **THEN** planning accepts a check that proves preservation while pending and after dismissal on the specified surfaces without accepting the confirmation

#### Scenario: A positional assertion leaves a mutation outcome unchecked
- **WHEN** a draft checks only a list position after a recognized removal or the continued presence of a single expected record
- **THEN** the planning diagnostic identifies the missing count or before and after comparison
- **AND** the service freezes the plan only after the recognized outcomes are covered

### Requirement: Deploy a tested revision independently
The service SHALL deploy a passing revision's exact package with a data directory specific to the target app. A new app SHALL start without user records. Reapplying a revision to the same app SHALL preserve its records.

#### Scenario: Deploy after a verification run
- **GIVEN** the acceptance runner has created test records in its disposable environment
- **WHEN** the caller deploys the tested revision to a new app
- **THEN** the app starts with its declared surfaces and no test records
- **AND** deploying the revision requires no model call

#### Scenario: Repeat deployment to a used app
- **GIVEN** the user has created one record in a deployed app
- **WHEN** the caller deploys the same revision to that app again
- **THEN** the original record is available exactly once

#### Scenario: The stored package differs from the tested revision
- **GIVEN** a stored package has changed after verification
- **WHEN** the caller requests deployment of its revision
- **THEN** the service rejects the revision before starting the package

### Requirement: Update an existing deployment
The service SHALL check the expected base revision before applying an update and preserve existing app records through compatible updates. A change that requires transforming stored records SHALL specify how those records will be migrated.

#### Scenario: Updated behavior runs over earlier data
- **GIVEN** a user has entered data under the current revision
- **WHEN** a compatible update based on that revision is deployed
- **THEN** the new behavior is available against the previously entered records

#### Scenario: A newer revision is already live
- **GIVEN** the deployed revision has changed since a caller prepared an update
- **WHEN** the caller requests deployment using the stale base revision
- **THEN** the service reports a conflict and the newer revision continues serving the app
