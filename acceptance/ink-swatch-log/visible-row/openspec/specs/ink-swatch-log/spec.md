# Ink Swatch Log Visible Row Specification

## Purpose

Let an ink collector identify the family color and deletion control for each saved swatch in the browser.

## Requirements

### Requirement: Save and display swatches
The browser page SHALL let the user save swatches through fields labeled `Ink name` and `Color family` and a button labeled `Add swatch`. The page SHALL display each saved swatch in a table named `Swatches` with the ink name and family.

#### Scenario: A saved swatch has a visibly labeled Delete button
- **GIVEN** the user has saved `Aurora Black` with family `black` and `Diamant Grey` with family `grey` through the browser form
- **WHEN** the user views the browser listing
- **THEN** the row containing `Aurora Black` in the `Swatches` table shows a button with visible text `Delete`

### Requirement: Show the swatch family color on a chip
Each saved swatch row SHALL render a small color chip beside the ink name, exposed as an image named `Color chip`. The chip SHALL show the family color as its background. The black family color is `#1c1c1e` and the grey family color is `#5a5a5e`.

#### Scenario: A saved swatch shows its family color on a visible chip
- **GIVEN** the user has saved `Aurora Black` with family `black` and `Diamant Grey` with family `grey` through the browser form
- **WHEN** the user views the browser listing
- **THEN** the row containing `Aurora Black` in the `Swatches` table shows a visible image named `Color chip` with computed `background-color` `#1c1c1e`
