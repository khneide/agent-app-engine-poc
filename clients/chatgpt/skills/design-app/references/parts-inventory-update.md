# Parts Inventory Specification

## Purpose

Let a workshop owner enter a parts count at the bench and find stock that needs replenishment. The low-stock view must work with counts already entered in the inventory.

## Requirements

### Requirement: Record the current count of a part
The browser UI SHALL accept a part name and a nonnegative integer quantity through fields labeled `Part` and `Quantity` and a `Save count` button. Its `Stock` table SHALL show the latest saved quantity for each part.

#### Scenario: A second count replaces the first count
- **GIVEN** the owner has saved 8 for `M6 nut`
- **WHEN** the owner saves 5 for `M6 nut`
- **THEN** the Stock table contains one row for `M6 nut` showing 5

### Requirement: Find parts below a chosen quantity
The browser UI SHALL let the owner enter a nonnegative integer in `Below quantity` and choose `Find parts`. A `Low stock` table SHALL list the part name and current quantity for every part strictly below the threshold, including parts saved under the previous revision.

#### Scenario: Find an earlier record below the threshold
- **GIVEN** the owner saved 2 for `M6 bolt` and 5 for `M6 nut` in the base revision
- **WHEN** the owner opens the updated app, enters 5 in `Below quantity`, and chooses `Find parts`
- **THEN** the Low stock table contains exactly one row showing `M6 bolt` and 2
- **AND** the Stock table still shows the two original counts
