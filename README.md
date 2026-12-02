# Agent app engine

A service an expert agent can use to build a durable app for a user. The consuming agent decides when an app would help and describes the behavior it needs. The build service turns that specification into an independently runnable PocketBase + HTMX app. A user can open the app directly, and an authorized client can call the operations the app exposes.

This workspace contains the specifications for a local proof of concept and a runnable workout reference package. The first experiment starts with a hand-authored OpenSpec. It succeeds when the builder can produce a working package, then revise it while preserving records entered under the first revision.

## Project guide

| Document | Use it to answer |
| --- | --- |
| [PoC brief](docs/poc.md) | What are we trying to prove, and what would count as success? |
| [Decision log](docs/decisions.md) | Which choices are settled, proposed for the trial, or deferred? |
| [Development process](docs/development.md) | What should we build first, and how will we verify each milestone? |
| [Engine OpenSpec](openspec/specs/app-build/spec.md) | What behavior does the build service owe its callers? |
| [Workout app OpenSpec](examples/workout-tracker/openspec/specs/workout-tracking/spec.md) | What does an example caller actually submit? |
| [Agent instructions](AGENTS.md) | How should a coding agent work in this repository? |

## Run the workout reference package

Preparation requires Python 3.8+, curl, and access to GitHub. The script selects the macOS or Linux archive for ARM64 or x86-64, verifies both downloads against pinned SHA-256 digests, and installs PocketBase 0.40.6 and HTMX 4.0.2 inside the package. Run it once from a fresh checkout. [PocketBase release](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) · [HTMX release](https://github.com/bigskysoftware/htmx/releases/tag/v4.0.2)

```sh
package="$PWD/examples/workout-tracker/reference"
"$package/prepare"
```

Start the app on an available loopback port with a disposable data directory. The launcher runs in the foreground. This example backgrounds it so the same shell can check readiness and later stop the process.

```sh
data_dir="$(mktemp -d "${TMPDIR:-/tmp}/workout-data.XXXXXX")"
"$package/start" --port 8090 --data-dir "$data_dir" &
app_pid=$!
curl -fsS --retry 29 --retry-delay 1 --retry-connrefused --retry-max-time 30 http://127.0.0.1:8090/healthz
```

A successful check returns HTTP 200 with `{"status":"ok"}` after the workout collection migration has run. Startup errors appear in the launching terminal.

Open the [workout tracker](http://127.0.0.1:8090/) and log a squat working set, a row working set, and a squat warm-up on 2026-12-01. Under **Week starting**, select 2026-11-30 and choose **View week**. The history shows three rows and **Working sets** shows 2. Select 2026-12-07 to see an empty history and a count of 0.

Connect a Streamable HTTP MCP client to `http://127.0.0.1:8090/mcp`. Initialize the connection, discover `weeklyTotals`, then call it with `{"weekStarting":"2026-11-30"}`. Its `structuredContent` is `{"workingSets":2}`. The operation accepts a Monday calendar date. [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

Stop the package before starting it again on the same port.

```sh
kill -TERM "$app_pid"
wait "$app_pid"
```

Repeat the start and readiness commands with the same `data_dir` to reopen the database. The three sets and both weekly totals persist.

## Check a workout package

With Node.js 20.3+ on macOS or Linux and a prepared package, run the independent lifecycle check from the repository root. It needs an available loopback port and writable temporary storage.

```sh
acceptance/workout-tracker/check --package "$PWD/examples/workout-tracker/reference"
```

The command starts the supplied package, waits up to 30 seconds for HTTP 200 from `/healthz`, sends SIGTERM, then starts it again with the same temporary data directory. It stops the package and removes that directory on completion. A successful run prints `PASS Package starts and restarts (launcher)` and exits zero. A failure exits nonzero and reports the scenario, surface, expected result, and observation. Launcher errors include the tail of package output when available.

Run the lifecycle regression checks with `node --test acceptance/workout-tracker/lifecycle.test.mjs`. They exercise data reuse, scenario isolation, and shutdown after errors using disposable launchers. The hanging launcher takes about 35 seconds to reach its readiness and shutdown deadlines.

## Validate the specifications

From the project root, run these checks with the OpenSpec CLI:

```sh
openspec validate app-build --type spec --strict --no-interactive
openspec validate establish-reference-package --type change --strict --no-interactive
(cd examples/workout-tracker && openspec validate workout-tracking --type spec --strict --no-interactive)
```

The example has its own OpenSpec root so it can be submitted as input to the engine. These checks validate the documents' structure. The milestones add executable checks against a running package. [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec/blob/main/docs/cli.md)
