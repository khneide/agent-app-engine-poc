# Warm-up counting defect

On 2026-12-02 the independent runner at revision `ba7ffaeb5ed21cba9463a094a924a6867d5a13c3` checked the reference package from the same revision on macOS ARM64. The prepared package used PocketBase 0.40.6 and HTMX 4.0.2. The runner used Node.js 24.15.0, Playwright 1.65.2, Chrome 158.0.8127.107 and MCP SDK 1.32.2.

| Run | Exit | Observation |
| --- | ---: | --- |
| Original reference | 0 | All four checks passed. The mixed-set history contained three entries, and the browser and MCP reported two working sets before and after restart. |
| Copy counting warm-ups | 1 | The launcher and persisted bench-press checks passed. The mixed-set check stopped at the browser total before restart. |
| Original reference again | 0 | The runner printed the same four passing lines as the first run. |

Both reference runs printed

```text
PASS Package starts and restarts (launcher)
PASS A logged set persists across a restart
PASS Warm-ups stay visible and only working sets contribute to the count
PASS A week with no entries has a zero count
```

The copy printed

```text
PASS Package starts and restarts (launcher)
PASS A logged set persists across a restart
FAIL Warm-ups stay visible and only working sets contribute to the count — browser (before restart) expected Working sets for 2026-11-30 to be "2", observed "3"
```

## Reproduce

Prepare the reference and install the runner dependencies as described in the [README](../../../README.md#check-a-workout-package). From the repository root, run the baseline and copy the prepared package to a temporary directory.

```sh
export WORKOUT_BROWSER_CHANNEL=chrome  # Omit when using Playwright's Chromium headless shell.
reference="$PWD/examples/workout-tracker/reference"
candidate="$(mktemp -d "${TMPDIR:-/tmp}/workout-defect.XXXXXX")/candidate"
acceptance/workout-tracker/check --package "$reference"
cp -R "$reference" "$candidate"
```

In `$candidate/pb_hooks/workouts.js`, change the predicate in `weeklyReport` from `entry.setType === "working"` to `entry.setType === "working" || entry.setType === "warm-up"`. This was the only difference in a recursive comparison of the prepared packages. Run the same check on the copy, then on the original.

```sh
acceptance/workout-tracker/check --package "$candidate"
acceptance/workout-tracker/check --package "$reference"
```
