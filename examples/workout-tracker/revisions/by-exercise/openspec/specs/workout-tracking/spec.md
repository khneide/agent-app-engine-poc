# Workout Tracking Specification

## Purpose

Let a user record workout sets during a session and let their wellness agent review the weekly working-set count. The user and their agent should see consistent results across sessions.

## Requirements

### Requirement: Record and revisit workout sets
The app's root page SHALL provide a form with accessible labels `Date`, `Exercise`, `Repetitions`, `Set type`, `Weight`, and `Weight unit`, and a button named `Log set`. `Date` SHALL accept dates in YYYY-MM-DD format. `Set type` and `Weight unit` SHALL be native selects with visible options `Working` and `Warm-up`, and `lb` and `kg`, respectively. `Weight` SHALL accept a blank value or a nonnegative number, including decimals. Sets SHALL persist after closing the page or restarting the app.

#### Scenario: A logged set persists across a restart
- **GIVEN** an empty workout history
- **WHEN** the user views the week starting 2026-11-30 and uses `Log set` to log eight repetitions of bench press at 135.5 lb as a working set on 2026-12-01
- **THEN** the set appears in the selected week's history without requiring a separate refresh
- **AND** after the app restarts and the user reopens the same week's history, exactly one entry shows `2026-12-01`, `bench press`, `8`, `working`, and `135.5 lb`

### Requirement: View a calendar week of workout history
The app SHALL let the user choose a Monday in YYYY-MM-DD format through a field labeled `Week starting` and a button named `View week`. The action SHALL update the history and count for the week from that Monday through Sunday, and show the selected Monday in YYYY-MM-DD format as visible page text outside the input. The history SHALL use a table with accessible name `Set history` and columns `Date`, `Exercise`, `Repetitions`, `Set type`, and `Weight`.

#### Scenario: The history shows the entries for the selected week
- **GIVEN** sets logged in the selected week, including earlier entries without a weight
- **WHEN** the user selects that week
- **THEN** each recorded set has exactly one table body row with its YYYY-MM-DD date, exercise, numeric repetitions, and set type `working` or `warm-up`
- **AND** the `Weight` cell shows the entered amount and unit separated by a space, including `0 kg` when entered
- **AND** a blank `Weight` appears as an em dash (`—`) even when a `Weight unit` was selected

### Requirement: Report weekly working sets through the UI and MCP
The web UI SHALL show only the integer working-set count in a visible element with role `status` and accessible name `Working sets`. The app SHALL expose an MCP Streamable HTTP endpoint at `/mcp` that supports initialization and lists `weeklyTotals` in tool discovery. The tool SHALL accept a Monday in YYYY-MM-DD format as `weekStarting` and return the same count as the UI in the integer field `structuredContent.workingSets`.

#### Scenario: Warm-ups stay visible and only working sets contribute to the count
- **GIVEN** the user has logged a five-repetition squat working set at 60 kg, a ten-repetition row working set with a blank weight and no new unit selection, and a twelve-repetition squat warm-up at 0 kg on 2026-12-01
- **WHEN** the user views the week starting 2026-11-30
- **THEN** all three sets appear in the week's history and the displayed count is 2
- **AND** the weight column shows `60 kg` for the squat working set, `—` for the row, and `0 kg` for the squat warm-up
- **AND** calling `weeklyTotals` with `weekStarting` set to `2026-11-30` returns `workingSets` equal to 2

#### Scenario: A week with no entries has a zero count
- **GIVEN** the only logged sets are dated 2026-12-01
- **WHEN** the user views the week starting 2026-12-07
- **THEN** the displayed count is 0
- **AND** the history shows either the table with zero body rows or a visible message containing `No sets` or `No entries`. Any such message appears outside the table.
- **AND** calling `weeklyTotals` for that week returns `workingSets` equal to 0

#### Scenario: The MCP endpoint handles GET and rejects invalid origins
- **WHEN** a client requests an event stream with `GET /mcp` and an absent or same-origin `Origin` header
- **THEN** the app returns HTTP 405 because it offers no server-sent event stream
- **WHEN** a request to `/mcp` over GET or POST carries an `Origin` other than the app's own origin
- **THEN** the app returns HTTP 403

### Requirement: Break down weekly working sets by exercise
For the selected week, the UI SHALL show a visible table named `Working sets by exercise` with columns `Exercise` and `Working sets`. Each stored exercise name with working sets in that week SHALL appear once with its count. The `weeklyTotals` tool SHALL include the same names and integer counts in the object `structuredContent.workingSetsByExercise`. Row and key order are unspecified.

#### Scenario: Review records logged before the summary was added
- **GIVEN** the three mixed sets in the warm-up scenario were logged under the earlier revision
- **WHEN** the user opens the week of 2026-11-30 after updating the app
- **THEN** all three original history rows and weights are present exactly once and the displayed working-set count is 2
- **AND** the breakdown table contains exactly the rows `squat | 1` and `row | 1`
- **AND** calling `weeklyTotals` for that week returns `workingSets` equal to 2 and `workingSetsByExercise` equal to `{"squat":1,"row":1}`

#### Scenario: A later working set contributes to the same exercise
- **GIVEN** the three earlier sets and a new squat working set logged on 2026-12-02
- **WHEN** the user views the same week
- **THEN** the UI and MCP both report 3 working sets, including 2 for squat and 1 for row

#### Scenario: A week has no working sets
- **GIVEN** the week of 2026-12-07 is empty or contains only warm-ups
- **WHEN** the user selects that week
- **THEN** the breakdown table has zero body rows and the overall count is 0
- **AND** calling `weeklyTotals` for that week returns `workingSets` equal to 0 and `workingSetsByExercise` equal to `{}`
