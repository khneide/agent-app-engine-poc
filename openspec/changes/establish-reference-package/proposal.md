# Establish the reference package

## Why

Before asking the builder to generate an app, we need evidence that a real package can meet the [workout specification](../../../examples/workout-tracker/openspec/specs/workout-tracking/spec.md) and that an independent runner can detect a broken implementation.

## What Changes

- Build a reference app directly from the workout spec.
- Give the app and acceptance runner a shared launch contract. The runner will also be usable with a future generated package.
- Exercise the passing app, a disposable copy with an incorrect calculation, and the original package again.

## Capabilities

### New Capabilities

- `local-package` defines how to start, probe, stop, and restart a candidate with caller-supplied storage.

## Impact

Milestone 1 introduces a reference package, an external acceptance runner, and reproducible local instructions. The model-assisted builder and deployment service come in subsequent milestones.
