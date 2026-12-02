# Generate an app package from a specification

## Why

Milestone 2 proved that the engine can verify and deploy a prepared package. Milestone 3 tests the PoC hypothesis with the same independent runner. Can a builder produce a passing app from the client's specification, starting with an empty source directory and using only the declared build inputs?

## What Changes

- Add a local generation command. Validate and preserve the submitted document, then ask a builder to plan and implement the package.
- Verify each candidate through the existing package lifecycle. Give the builder actionable failure diagnostics and a bounded opportunity to repair the app.
- Keep the design, tasks, generated source, attempt results, and package identity together under one inspectable build ID.

## Capabilities

### Modified Capabilities

- `app-build` gains requirements for generating a candidate, repairing it, and retrieving the evidence for a generated build.

## Impact

The engine gains a model-backed workflow and a deterministic test path. The workout example supplies the first client submission and the existing browser and MCP acceptance runner. Passing revisions use the existing deployment operation. Updating a used app to a different revision remains milestone 4.
