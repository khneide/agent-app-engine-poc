# Revise a used app

## Why

Milestone 3 produced a workout app whose tested revision survives a restart. Milestone 4 asks whether the builder can extend that app after a user has entered records. An empty-database test alone would miss a revision that creates a second collection and loses sight of the original sets.

## What Changes

- Build from a named passing revision's source and a complete revised client spec. Record the parent and the exact source used.
- Check the candidate against records written by the base package before publishing the update. Apply the passing package to a stopped local app whose current revision matches the expected base. A stale request against a running app returns a conflict.
- Use the workout example to verify an additive weekly breakdown through the browser and MCP, along with the original history, total, and transport checks.

## Capabilities

### Modified Capabilities

- `app-build` gains scenarios for building from a verified parent, checking an upgrade with disposable data, and conditionally replacing a used app's revision.

## Impact

The engine gains a local revision command and a conditional deployment option. The example supplies a [complete revision-two submission](../../../examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md) and owns the workout assertions. The implementation tasks cover a deterministic runner and a separate live model trial.
