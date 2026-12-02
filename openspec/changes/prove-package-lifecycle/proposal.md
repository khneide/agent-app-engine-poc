# Prove the package lifecycle

## Why

The reference app already survives a process restart. Milestone 2 needs to prove that the engine can find the exact package that passed verification and the records belonging to a particular app when a caller deploys it again.

## What Changes

- Validate a submitted spec, preserve the accepted document, and let a caller retrieve the build's outcome.
- Supply a prepared package as the candidate. Run its independent acceptance checks against a stored copy and publish that copy as a revision on success.
- Deploy a revision locally by revision ID and target app ID. Exercise the full lifecycle with the workout example.

## Capabilities

### Modified Capabilities

- `app-build` adds scenarios for retrieving build evidence after the submission changes and deploying a passing revision after the candidate directory is gone. The existing validation, verification, and repeat-deployment scenarios also apply.

## Impact

The implementation adds local engine operations, a fixture-driven integration check, and clean-checkout instructions. The workout package and runner supply the fixture. Generation and repair belong to milestone 3. Updating an app to a different revision belongs to milestone 4.
