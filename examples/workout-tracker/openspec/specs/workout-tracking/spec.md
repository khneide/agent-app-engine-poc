# Workout Tracking Specification

## Purpose

Let a user record workout sets during a session and let their wellness agent review the weekly working-set count. The user and their agent should see consistent results across sessions.

## Requirements

### Requirement: Record and revisit workout sets
The app SHALL provide a standalone web form to log the date, exercise, repetitions, set type (warm-up or working), and optional weight. The form SHALL accept nonnegative weights, including decimals, in lb or kg. Sets SHALL remain visible in history after closing the page or restarting the app. History SHALL show the weight and unit or a dash for sets without a weight, including earlier entries.

#### Scenario: A logged set persists across a restart
- **GIVEN** an empty workout history
- **WHEN** the user logs eight repetitions of bench press at 135.5 lb as a working set on 2026-12-01 through the form
- **AND** the app restarts and the user reopens its history
- **THEN** exactly one entry shows bench press, eight repetitions, 135.5 lb, working, and 2026-12-01

### Requirement: Report weekly working sets through the UI and MCP
The app SHALL show the weekly working-set count in the web UI and expose the same count through an MCP operation named `weeklyTotals`. The operation SHALL accept a Monday calendar date named `weekStarting` and return the count as an integer named `workingSets`. The week includes that Monday through the following Sunday.

#### Scenario: Warm-ups stay visible and only working sets contribute to the count
- **GIVEN** the user has logged one squat working set at 60 kg, one row working set with the weight field left blank, and one squat warm-up at 0 kg on 2026-12-01
- **WHEN** the user views the week starting 2026-11-30
- **THEN** all three sets appear in the week's history and the displayed count is 2
- **AND** the weight column shows 60 kg for the squat working set, a dash for the row, and 0 kg for the squat warm-up
- **AND** calling `weeklyTotals` with `weekStarting` set to `2026-11-30` returns `workingSets` equal to 2

#### Scenario: A week with no entries has a zero count
- **GIVEN** the only logged sets are dated 2026-12-01
- **WHEN** the user views the week starting 2026-12-07
- **THEN** the displayed count is 0
- **AND** calling `weeklyTotals` for that week returns `workingSets` equal to 0
