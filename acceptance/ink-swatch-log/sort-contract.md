# Swatch Listing Order Specification

## Purpose

Browse saved ink swatches with selectable sorting, and read the same records through the list operation.

## Requirements

### Requirement: Sort the listing by name or by color
The page SHALL provide a sort control with two deterministic orders. By name (default when the page opens) lists rows alphabetically by ink name exactly like `listSwatches`. By color groups rows by family in spectrum order — black, blue, blue-black, brown, green, grey, orange, pink, purple, red, teal, yellow — ties within a family breaking alphabetically by ink name. Unlisted families sort last, by family name then ink name. Sorting SHALL NOT alter records or `listSwatches`.

#### Scenario: The page opens sorted by name
- **GIVEN** saved records `Diamant Grey` (grey), `Aurora Black` (black), and `Iroshizuku Tsuki-yo` (blue)
- **WHEN** the user opens the page
- **THEN** rows appear ordered `Aurora Black`, `Diamant Grey`, `Iroshizuku Tsuki-yo`

#### Scenario: Sorting by color groups families in spectrum order
- **GIVEN** saved records `Diamant Grey` (grey), `Iroshizuku Tsuki-yo` (blue), `Aurora Black` (black), and `Diamant Brown` (brown)
- **WHEN** the user selects sort by color
- **THEN** rows appear ordered `Aurora Black`, `Iroshizuku Tsuki-yo`, `Diamant Brown`, `Diamant Grey`

#### Scenario: Ties within a family sort by ink name
- **GIVEN** saved records `Iroshizuku Tsuki-yo` (blue) and `Pilot Fuyu-gaki` (blue)
- **WHEN** the user selects sort by color
- **THEN** `Pilot Fuyu-gaki` appears above `Iroshizuku Tsuki-yo`

#### Scenario: Sorting the page does not change listSwatches
- **GIVEN** the page is currently sorted by color
- **WHEN** the agent calls `listSwatches`
- **THEN** `items` is still ordered alphabetically by ink name
