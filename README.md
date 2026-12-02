# Agent app engine

A service an expert agent can use to build a durable app for a user. The consuming agent decides when an app would help and describes the behavior it needs. The build service turns that specification into an independently runnable PocketBase + HTMX app. A user can open the app directly, and an authorized client can call the operations the app exposes.

This workspace contains the specifications for a local proof of concept and the first runnable part of the workout reference package. The first experiment starts with a hand-authored OpenSpec. It succeeds when the builder can produce a working package, then revise it while preserving records entered under the first revision.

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

Start the app on an available loopback port with a disposable data directory. The launcher runs in the foreground. This example backgrounds it so the same shell can check readiness and stop the process.

```sh
data_dir="$(mktemp -d "${TMPDIR:-/tmp}/workout-data.XXXXXX")"
"$package/start" --port 8090 --data-dir "$data_dir" &
app_pid=$!
curl -fsS --retry 29 --retry-delay 1 --retry-connrefused --retry-max-time 30 http://127.0.0.1:8090/healthz
kill -TERM "$app_pid"
wait "$app_pid"
```

A successful check returns HTTP 200 with `{"status":"ok"}` after the workout collection migration has run. Startup errors appear in the launching terminal. Repeat the launch with the same absolute data directory to reopen the database. Milestone task 1.2 adds the workout form and MCP operation.

## Validate the specifications

From the project root, run these checks with the OpenSpec CLI:

```sh
openspec validate app-build --type spec --strict --no-interactive
openspec validate establish-reference-package --type change --strict --no-interactive
(cd examples/workout-tracker && openspec validate workout-tracking --type spec --strict --no-interactive)
```

The example has its own OpenSpec root so it can be submitted as input to the engine. These checks validate the documents' structure. The milestones add executable checks against a running package. [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec/blob/main/docs/cli.md)
