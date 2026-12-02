# Local Package Specification

## Purpose

Give a local caller a consistent way to exercise a standalone app package and revisit the same data after restarting it.

## ADDED Requirements

### Requirement: Launch with caller-selected storage and port
The package SHALL accept a local port and data directory, run in the foreground on loopback, and signal readiness through a documented HTTP endpoint after its required startup work completes.

#### Scenario: Launch a fresh instance
- **WHEN** the caller starts the package on an available port with an empty writable directory
- **THEN** the readiness endpoint returns HTTP 200 when the declared surfaces are ready to accept requests
- **AND** the caller can exercise those surfaces on the selected port

### Requirement: Preserve records across a restart
The package SHALL shut down on the caller's termination signal and reuse records from the supplied data directory on a subsequent launch.

#### Scenario: Restart after writing a record
- **GIVEN** an entry was successfully written through a public app surface
- **WHEN** the caller stops the package and starts it again with the same data directory
- **THEN** the caller can retrieve the original entry exactly once through the app
