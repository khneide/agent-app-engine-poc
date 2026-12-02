# Shared contract for milestone 1

The [workout spec](../../../examples/workout-tracker/openspec/specs/workout-tracking/spec.md) owns the expected behavior. Supply that spec and this contract to both assignments. The runner developer can work without reading the reference implementation.

## Package and runner

| Interface | Proposed contract |
| --- | --- |
| Reference package | Build under `examples/workout-tracker/reference/`. Use the PocketBase 0.40.6 binary with its JS hooks, migrations, server-rendered views, and locally served HTMX 4.0.2 assets. Document a reproducible preparation command and prerequisites for the development machine. [PocketBase release](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) · [HTMX release](https://github.com/bigskysoftware/htmx/releases/tag/v4.0.2) |
| Launch | From any working directory, invoke `<package>/start --port <port> --data-dir <absolute-directory>`. Bind to `127.0.0.1`. Poll `GET /healthz` until it returns 200 or the process exits. Allow 30 seconds for readiness. Send SIGTERM and wait for exit before restarting. |
| Browser | Serve the standalone UI at `/`. Provide labeled form controls for date, exercise, repetitions, set type, optional weight, and its unit, a submit button, and a visible week selector. The runner drives these user-facing controls and reads visible history and totals. |
| MCP | Serve Streamable HTTP at `/mcp`. The client initializes, discovers `weeklyTotals`, and calls it with `{"weekStarting":"2026-11-30"}`. Return the result in `structuredContent` as `{"workingSets":2}` for the mixed-set scenario. UI and MCP share the calculation. |
| Acceptance command | From the repo root, run `acceptance/workout-tracker/check --package <absolute-package-directory>`. The runner owns the process and temporary data directories, isolates scenarios, and uses the public surfaces. Exit zero on success. On failure, exit nonzero with the scenario, surface, expected result, and observation or startup error. |

### Browser controls for the workout example

Label the editable controls **Date**, **Exercise**, **Repetitions**, **Set type**, **Weight**, and **Weight unit**. Offer **Working** and **Warm-up** in the set type selector and **lb** and **kg** in the weight unit selector. Submit with **Log set**. Use the **Week starting** date field and **View week** button to select a week. Show the selected Monday as an ISO date and the integer total in a visible status named **Working sets**.

Show the selected week's entries in a table named **Set history**, with column headers **Date**, **Exercise**, **Repetitions**, **Set type**, and **Weight**. Display dates as YYYY-MM-DD and weights with their unit, such as `135.5 lb`. Show a dash (—) for entries saved with the weight field left blank or before weight tracking. The runner accepts any column or row order. Logging a set in the selected week updates the visible history. An empty week may show a header-only table or a visible message containing “No sets” or “No entries”.

## Evidence

Run every scenario in the workout spec. For the mixed-set case, log the three entries through the browser, verify history and both totals, then repeat the observations after a restart. Use fresh data for the separate bench-press scenario. Exercise the empty week after populating the preceding week so an unfiltered count would fail.

In a disposable package copy, change the weekly total to include warm-ups. Run the unchanged acceptance command against that copy and capture the expected count of two and observed count of three. Rerun against the original revision and capture its passing result. Store the original spec and runner outside the candidate package.
