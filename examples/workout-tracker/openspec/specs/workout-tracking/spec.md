# Workout Tracking Specification

## Purpose

Let a user record workout sets during a session and let their wellness agent review the weekly working-set count. The user and their agent should see consistent results across sessions.

## Requirements

### Requirement: Record and revisit workout sets
The app SHALL provide a standalone web form for logging the date, exercise, repetitions, and set type. Set type SHALL be either warm-up or working. The user SHALL be able to revisit logged sets after closing the page or restarting the app.

#### Scenario: A logged set persists across a restart
- **GIVEN** an empty workout history
- **WHEN** the user logs eight repetitions of bench press as a working set on 2026-12-01 through the form
- **AND** the app restarts and the user reopens its history
- **THEN** exactly one entry shows bench press, eight repetitions, working, and 2026-12-01

### Requirement: Report weekly working sets through the UI and MCP
The app SHALL show the weekly working-set count in the web UI and expose the same count through an MCP operation named `weeklyTotals`. The operation SHALL accept a Monday calendar date named `weekStarting` and return the count as an integer named `workingSets`. The week includes that Monday through the following Sunday.

#### Scenario: Warm-ups stay visible and only working sets contribute to the count
- **GIVEN** the user has logged one squat working set, one row working set, and one squat warm-up on 2026-12-01
- **WHEN** the user views the week starting 2026-11-30
- **THEN** all three sets appear in the week's history and the displayed count is 2
- **AND** calling `weeklyTotals` with `weekStarting` set to `2026-11-30` returns `workingSets` equal to 2

#### Scenario: A week with no entries has a zero count
- **GIVEN** the only logged sets are dated 2026-12-01
- **WHEN** the user views the week starting 2026-12-07
- **THEN** the displayed count is 0
- **AND** calling `weeklyTotals` for that week returns `workingSets` equal to 0
