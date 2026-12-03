## ADDED Requirements

### Requirement: Generate an update from a passing revision
The service SHALL accept a complete revised specification and a named base revision for generation. It SHALL start the builder from a private copy of the base revision's verified application source and retain the base identity and accepted inputs with the update build.

#### Scenario: A revised specification fails strict validation
- **WHEN** a caller submits an invalid revised specification and names a base revision
- **THEN** the service returns the validation diagnostics before resolving the base or creating a build
- **AND** the builder and runner receive no work

#### Scenario: Revise the source that produced the deployed package
- **GIVEN** a generated passing revision with a retained source snapshot
- **WHEN** a caller submits a valid revised spec and names that revision as the base
- **THEN** planning can read the base and revised specs and the exact source of the passing attempt
- **AND** edits and repairs affect only the new workspace
- **AND** inspection identifies the parent and its package and source digests, both retained specs, and the plan's client-visible changes and migration intent

#### Scenario: The base cannot supply verified source
- **GIVEN** a valid revised specification
- **WHEN** the named base is unpublished, has no retained source, or fails its package or source digest check
- **THEN** the service returns an inspectable diagnostic identifying the unusable base before invoking the builder or runner

### Requirement: Verify an update over base-created data
The service SHALL provide the independent update runner with isolated launchers for the base and candidate and disposable storage for testing the transition. It SHALL publish the candidate only after the full runner passes and the tested package identity is confirmed.

#### Scenario: The runner exercises both packages
- **GIVEN** an update from a published base package
- **WHEN** the runner starts the base, writes records, stops the base, and starts the candidate on the same disposable data
- **THEN** each launcher runs its assigned package and the runner can check the records through the candidate
- **AND** the attempt records the base package digest verified before and after the runner

#### Scenario: The base differs from its published package
- **WHEN** the base package fails its digest check before or after the runner
- **THEN** the attempt fails with a base package diagnostic and publishes no revision

#### Scenario: A fresh installation passes but existing records become inaccessible
- **GIVEN** the runner has written records through the base app and stopped it
- **WHEN** the candidate passes clean-install checks but fails a scenario on the same disposable data
- **THEN** the update attempt records the failure and its diagnostic
- **AND** each permitted repair repeats the complete verification with fresh disposable data
- **AND** exhaustion leaves the build without a deployable revision

## MODIFIED Requirements

### Requirement: Update an existing deployment
The service SHALL apply a passing update only when the target's current revision and the candidate's recorded parent match the caller's expected base. It SHALL preserve existing app records through compatible updates. A change that transforms stored records SHALL specify the migration and include it in the verified package.

#### Scenario: Updated behavior runs over earlier data
- **GIVEN** a user has entered data under the current revision and stopped the local app
- **WHEN** a compatible update based on that revision is deployed with the matching expected base
- **THEN** the new behavior is available against the previously entered records
- **AND** the target records the new revision after the tested package reaches readiness
- **AND** stopping and reapplying that revision preserves the records exactly once

#### Scenario: A newer revision is already live
- **GIVEN** the deployed revision has changed since a caller prepared an update
- **WHEN** the caller requests deployment using the stale base revision
- **THEN** the service reports a conflict identifying the expected and current revisions
- **AND** the newer revision continues serving the app and its existing data

#### Scenario: The candidate was built from a different parent
- **GIVEN** the caller names the target's current revision as the expected base
- **WHEN** the requested revision was built from another base or carries no parent
- **THEN** the service rejects the replacement before starting the package or changing the target

#### Scenario: A conditional deployment targets a new app
- **WHEN** the caller specifies an expected base for a target with no deployed revision
- **THEN** the service rejects the request and creates no deployment

#### Scenario: A replacement request omits the expected base
- **GIVEN** the target has a current revision
- **WHEN** the caller requests a different revision without an expected base
- **THEN** the service rejects the replacement and identifies the current revision

#### Scenario: Two updates compete for the same app
- **GIVEN** two candidate revisions share the target's current revision as their expected base
- **WHEN** callers request both updates while the app is stopped
- **THEN** at most one replaces the current revision
- **AND** a competing request that sees the base still current and locked receives a busy diagnostic
- **AND** a competing request that sees the winner as current receives a conflict

#### Scenario: Update startup fails after changing data
- **GIVEN** a passing update is starting against a stopped app with user records
- **WHEN** startup changes stored data and fails before readiness
- **THEN** the service reports the failure and retains the prior revision as current
- **AND** restarting the prior revision recovers the records as they were before the update

#### Scenario: Deployment resumes after an interruption
- **GIVEN** the local deployment controller stopped unexpectedly during an update and left a recovery journal
- **WHEN** the operator confirms both processes stopped, clears the guard, and deploys the recorded revision again
- **THEN** the service restores the prior data if the prior revision is still current
- **AND** if the new revision was committed, the service starts it with the migrated data
- **AND** the service reports a recovery diagnostic before startup if it cannot resolve the journal
