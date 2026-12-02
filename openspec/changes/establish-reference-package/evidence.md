# Milestone 1 verification

## Warm-up counting defect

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

### Reproduce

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

## Clean checkout

On 2026-12-02 a fresh local clone (`git clone --no-local`) of `7a673e856720609cd63c2a3b7def8efc97fcca48` started without a PocketBase binary, HTMX asset, or runner `node_modules`. The checks ran on macOS ARM64 with Python 3.9.6, Node.js 24.15.0, npm 11.12.1, and OpenSpec 1.17.0. [README commands](../../../README.md#run-the-workout-reference-package)

| Check | Observed result |
| --- | --- |
| Prepare and install | Preparation verified and installed PocketBase 0.40.6 and HTMX 4.0.2. After `npm ci`, Playwright 1.65.2 downloaded Chrome Headless Shell 159.0.8154.6 into an empty browser cache. The runner used that shell. |
| Launch and stop | With an empty data directory, `GET http://127.0.0.1:8090/healthz` returned HTTP 200 and `{"status":"ok"}`. The process exited zero on SIGTERM and released the port. |
| Acceptance CLI | All four checks passed. The launcher restarted. History showed exactly one eight-rep bench press after restart. All three mixed sets remained visible and both the UI and MCP reported 2 before and after restart. Both surfaces reported 0 for the following week. |
| Lifecycle regressions | All three tests passed, covering storage reuse and isolation, launcher failure diagnostics, and cleanup after a readiness timeout. |
| Strict OpenSpec validation | The engine spec `app-build`, change `establish-reference-package`, and client spec `workout-tracking` each validated and exited zero. |

macOS x86-64 and Linux ARM64/x86-64 were untested in this run.
