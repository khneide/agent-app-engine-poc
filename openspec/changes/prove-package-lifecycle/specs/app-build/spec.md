## ADDED Requirements

### Requirement: Retrieve the accepted specification and build outcome
The service SHALL assign an ID to each accepted build and use it to retrieve the submitted specification and verification outcome across local invocations. A passing outcome SHALL link the results to the tested revision. A failing outcome SHALL identify the failing check and its diagnostic.

#### Scenario: Inspect a passing build after the input file changes
- **GIVEN** a submitted specification was accepted and its candidate passed verification
- **AND** the caller subsequently edited the input file
- **WHEN** the caller inspects the build by ID in a new invocation
- **THEN** the retrieved specification matches the bytes originally submitted
- **AND** the build identifies the passing results and tested revision

#### Scenario: Inspect a failed verification
- **GIVEN** a candidate failed an independent acceptance check
- **WHEN** the caller inspects the build by ID
- **THEN** the build identifies the failed check and its diagnostic
- **AND** the failed build supplies no deployable revision

## MODIFIED Requirements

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

#### Scenario: Deploy the same revision to a second app
- **GIVEN** a deployed app contains a user record
- **WHEN** the caller deploys its revision to a different app ID
- **THEN** the second app starts without user records
- **AND** the first app still contains its original record exactly once

#### Scenario: The stored package differs from the tested revision
- **GIVEN** a stored package has changed after verification
- **WHEN** the caller requests deployment of its revision
- **THEN** the service rejects the revision before starting the package

#### Scenario: Deploy after the candidate directory is removed
- **GIVEN** the caller has a passing revision ID and has removed the original candidate directory
- **WHEN** the caller deploys that revision to a target app
- **THEN** the service starts the stored package that passed verification
- **AND** the app is ready on its declared surfaces

#### Scenario: Reject a deployment without a passing revision
- **GIVEN** the caller supplies an unknown revision ID or the ID of a failed build
- **WHEN** the caller requests deployment to a target app
- **THEN** the service reports that the identifier does not resolve to a passing revision
- **AND** the service starts no package for the target app
