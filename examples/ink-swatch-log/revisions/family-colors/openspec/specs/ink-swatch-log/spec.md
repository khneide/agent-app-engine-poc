# Ink Swatch Log Specification

## Purpose

Fountain-pen and ink collectors record each ink bottle they own through chat (MCP operations the agent calls) and browse the complete swatch collection in a browser. Recording and the structured list stay on the chat surface; the browser surface is a swatch listing page on which every ink name is displayed in the color of its ink family.

## Requirements

### Requirement: Record a swatch from chat
The app SHALL expose an MCP write operation `addSwatch(inkName, colorFamily)` accepting a nonempty ink name and a nonempty color family. Every call SHALL append a new, separate record to the log: the operation is append-only and SHALL NEVER update, overwrite, merge, or deduplicate against an existing record, and the ink name is not unique — the same ink name may appear in any number of records. The operation SHALL return the saved record. All saved records SHALL persist across app restarts.

#### Scenario: A swatch is saved and survives restart
- **GIVEN** an empty swatch log
- **WHEN** the agent calls `addSwatch` with ink name `Iroshizuku Tsuki-yo` and color family `blue`
- **THEN** the result returns the saved record with ink name `Iroshizuku Tsuki-yo` and color family `blue`
- **AND** after a restart, `listSwatches` still returns that record

#### Scenario: Two adds of the same ink name create two records
- **GIVEN** the log already contains one record for ink name `River Ink` with color family `blue`
- **WHEN** the agent calls `addSwatch` again with ink name `River Ink` and color family `red`
- **THEN** `listSwatches` returns two records for `River Ink`, one blue and one red
- **AND** the browser shows both rows with ink names in `#1e3a8a` and `#9e2b25` respectively

### Requirement: List swatches ordered by ink name
The app SHALL expose an MCP read operation `listSwatches()` returning an `items` array in which every saved record appears exactly once with its ink name and color family, ordered alphabetically by ink name, case-insensitively, deterministically, and independently of insertion order.

#### Scenario: An empty log returns an empty items array
- **GIVEN** a fresh deployment with no swatch ever added
- **WHEN** the agent calls `listSwatches`
- **THEN** `items` is an empty array

#### Scenario: Ordering is deterministic and independent of insertion order
- **GIVEN** records added in this insertion order: `Montblanc Permanent Blue-Black`, `Aurora Black`, `Diamant Grey`
- **WHEN** the agent calls `listSwatches`
- **THEN** `items` is ordered `Aurora Black`, `Diamant Grey`, `Montblanc Permanent Blue-Black`

### Requirement: Browser swatch listing page
The app SHALL provide a browser page titled `Ink Swatch Log` listing every saved swatch — including records saved before this revision — as one row per record, ordered alphabetically by ink name exactly like `listSwatches`. Each row SHALL render the ink name as text in the color assigned to that record's color family by the color-mapping requirement, and SHALL show the color family as plain text. The page SHALL be read-only; recording swatches happens only through `addSwatch`.

#### Scenario: Saved swatches appear with names rendered in the ink color
- **GIVEN** saved records for `Aurora Black` (color family `black`), `Diamant Grey` (color family `grey`), and `Iroshizuku Tsuki-yo` (color family `blue`)
- **WHEN** the user opens the browser page
- **THEN** the page shows three rows ordered `Aurora Black`, `Diamant Grey`, `Iroshizuku Tsuki-yo`
- **AND** the ink name of each row is rendered in the color of its family: `#1c1c1e`, `#5a5a5e`, and `#1e3a8a` respectively
- **AND** each row also shows its color family as plain text

#### Scenario: A record saved under the previous revision still appears
- **GIVEN** a swatch saved via `addSwatch` while the previous revision was deployed
- **WHEN** the user opens the browser page after this revision is deployed
- **THEN** that swatch appears as a row in its family color and also appears in `listSwatches`

#### Scenario: An empty log shows an empty listing
- **GIVEN** a fresh deployment with no swatch ever added
- **WHEN** the user opens the browser page
- **THEN** the page shows no swatch rows

### Requirement: Fixed colors for named families
The listing page SHALL map named families case-insensitively: black `#1c1c1e`; blue `#1e3a8a`; blue-black `#232a4d`; brown `#6b4a32`; green `#2e6b46`; grey (also gray) `#5a5a5e`; orange `#c05a1e`; pink `#b0507a`; purple `#5b3a72`; red `#9e2b25`; teal `#1f6b6b`; yellow `#a8801f`.

#### Scenario: The same family maps to the same color regardless of case
- **GIVEN** one record with color family `Blue` and another record with color family `blue`
- **WHEN** the listing page renders both rows
- **THEN** both ink names render in the same color `#1e3a8a`

### Requirement: Durable colors for unlisted families
The app SHALL assign a distinct color to each of the first 24 unlisted families in a deployment. It SHALL trim surrounding whitespace and compare family names case-insensitively while retaining the saved label. An assigned color SHALL be retained through subsequent additions and restarts. Existing unlisted families SHALL be assigned during upgrade in normalized name order.

#### Scenario: Unknown families keep distinct colors through upgrade and restart
- **GIVEN** `coral` and `carmine` swatches exist before the upgrade
- **WHEN** the update is installed and the user appends a `CORAL` swatch
- **THEN** the earlier swatches retain their record IDs, ink names, and family labels
- **AND** the browser displays different computed colors for `coral` and `carmine`
- **AND** the browser displays the same computed color for `coral` and `CORAL`
- **AND** reopening the app after restart displays the same assignments

### Requirement: Append swatches after the palette fills
The app SHALL continue to append swatches once the palette is full. The browser SHALL render unassigned families in neutral `#3f3f46` text and explain the fallback. Named colors and previous assignments SHALL continue to apply.

#### Scenario: Logging continues when the family color palette is full
- **GIVEN** 24 different unlisted families have been saved
- **WHEN** the user logs swatches in another unlisted family and a family that already has an assignment
- **THEN** both records are appended and appear in the browser
- **AND** the 24 original families retain their distinct computed colors
- **AND** the additional family uses neutral `#3f3f46` text with a visible explanation
