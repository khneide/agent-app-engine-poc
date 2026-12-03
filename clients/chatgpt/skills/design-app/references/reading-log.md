# Reading Log Specification

## Purpose

Let a reader tell their agent when they finish a book and later ask how many books they finished in a calendar year. The reader counts every completion, including rereads.

## Requirements

### Requirement: Record a completion from chat
The app SHALL expose an MCP write operation `finishBook(title, finishedOn)` accepting a nonempty title and a calendar date in YYYY-MM-DD form. It SHALL return the recorded title and date and retain each completion across restarts.

#### Scenario: A completion survives restart
- **GIVEN** an empty reading log
- **WHEN** the agent calls `finishBook` with title `Dune` and date `2026-03-08`
- **THEN** the result contains `title: "Dune"` and `finishedOn: "2026-03-08"`
- **AND** after restart the 2026 completion count is 1

### Requirement: Count books finished in a calendar year
The app SHALL expose an MCP read operation `countFinished(year)` accepting an integer year and returning the integer `count` of completions dated in that year. Each reread counts as another completion.

#### Scenario: Two completions of the same title count twice
- **GIVEN** the agent logged separate completions of `Dune` on 2025-12-31, 2026-03-08, and 2026-10-12
- **WHEN** the agent calls `countFinished` with year `2026`
- **THEN** the result is `{"count":2}`
