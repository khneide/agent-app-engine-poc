# Agent app engine

A service an expert agent can use to build a durable app for a user. The consuming agent decides when an app would help and describes the behavior it needs. The build service turns that specification into an independently runnable PocketBase + HTMX app. A user can open the app directly, and an authorized client can call the operations the app exposes.

Milestone 1 established the hand-built workout reference and independent browser and MCP checks. When a copy counted a warm-up as a working set, the runner reported 3 against an expected 2. [Reference clean-checkout results](openspec/changes/establish-reference-package/evidence.md#clean-checkout) · [Warm-up defect results](openspec/changes/establish-reference-package/evidence.md#warm-up-counting-defect)

Milestone 2 proved the local package lifecycle. The engine validates a submitted OpenSpec, verifies a prepared package, and deploys the tested revision with durable data for each app. [Lifecycle clean-checkout results](openspec/changes/prove-package-lifecycle/evidence.md)

Milestone 3 generated a workout revision that passed the independent browser and MCP checks. Milestone 4 updated that app over existing records and verified the new weekly breakdown and stale update handling. [Generation results](openspec/changes/generate-app-package/evidence.md#mcp-transport-verification) · [Milestone 4 verification](openspec/changes/revise-used-app/evidence.md)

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

From the repository root, prepare the package with Python 3.8+, curl, and access to GitHub. The script selects the macOS or Linux archive for ARM64 or x86-64 and verifies both downloads against pinned SHA-256 digests. [PocketBase release](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) · [HTMX release](https://github.com/bigskysoftware/htmx/releases/tag/v4.0.2)

```sh
package="$PWD/examples/workout-tracker/reference"
"$package/prepare"
```

Once preparation prints `Prepared PocketBase 0.40.6 and HTMX 4.0.2` with your platform, start the app with an empty data directory. Use the same shell and make sure loopback port 8090 is free.

```sh
data_dir="$(mktemp -d "${TMPDIR:-/tmp}/workout-data.XXXXXX")"
"$package/start" --port 8090 --data-dir "$data_dir" &
app_pid=$!
curl -fsS --retry 29 --retry-delay 1 --retry-connrefused --retry-max-time 30 http://127.0.0.1:8090/healthz
```

A successful check returns HTTP 200 with `{"status":"ok"}` after the workout collection migration has run. Startup errors appear in the launching terminal.

Open the [workout tracker](http://127.0.0.1:8090/) and log a squat working set, a row working set, and a squat warm-up on 2026-12-01. Under **Week starting**, select 2026-11-30 and choose **View week**. The history shows three rows and **Working sets** shows 2. Select 2026-12-07 to see an empty history and a count of 0.

Enter a weight for any set and choose **lb** or **kg**. Leave the field blank when you only want to record repetitions. History shows a dash for sets without a recorded weight, including sets saved before weight tracking was added.

Connect a Streamable HTTP MCP client to `http://127.0.0.1:8090/mcp`. Initialize the connection, discover `weeklyTotals`, then call it with `{"weekStarting":"2026-11-30"}`. Its `structuredContent` is `{"workingSets":2}`. The operation accepts a Monday calendar date. [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

Stop the package before starting it again on the same port.

```sh
kill -TERM "$app_pid"
wait "$app_pid"
```

Repeat the start and readiness commands with the same `data_dir` to reopen the database. The three sets, their weights, and both weekly totals persist.

## Check a workout package

The independent runner needs Node.js 20.3+ with npm on macOS or Linux, a prepared candidate package, an available loopback port, and writable temporary storage. From the repository root, install its locked browser and MCP client dependencies and Playwright's matching Chromium headless shell.

```sh
(cd acceptance/workout-tracker && npm ci && npx playwright install --only-shell chromium)
```

On Linux, run `(cd acceptance/workout-tracker && npx playwright install-deps chromium)` if Playwright reports missing system libraries. If Google Chrome is already installed, you can skip the Chromium download and run the check with `WORKOUT_BROWSER_CHANNEL=chrome`.

Pass the directory containing the candidate's `start` executable. An absolute path can point outside this checkout.

```sh
acceptance/workout-tracker/check --package "$PWD/examples/workout-tracker/reference"
```

The command checks startup and restart, then exercises each workout scenario with its own temporary data. It logs sets through the browser and reopens the app in a fresh browser session after restarting the package with the same data. An independent Streamable HTTP MCP client discovers and calls `weeklyTotals` for the mixed-set and empty-week cases. The runner stops the package and removes each scenario's data on completion.

A successful run prints four `PASS` lines covering the launcher, the persisted bench press, the mixed-set history and totals, and the empty week. It exits zero. A failure exits nonzero and prints the scenario, surface, expected result, and observation. Launcher errors include the tail of package output when available.

Use the same prerequisites to run those checks plus the MCP transport checks. The larger run prints a fifth `PASS` when GET returns HTTP 405 for an event stream request and both methods return HTTP 403 for an invalid Origin. Use the executable as the `--runner` value to include these checks in a build.

```sh
acceptance/workout-tracker/check-with-transport --package "$PWD/examples/workout-tracker/reference"
```

To check the [per-exercise revision](examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md), provide the package used before the update and a prepared candidate with the new summary. Use the same browser, Node.js, and temporary storage prerequisites.

```sh
acceptance/workout-tracker/check-update --package "$candidate_package" --base-package "$base_package"
```

The runner prints the original five `PASS` lines, then three more for retained history and totals after an upgrade and restart, the effect of a second squat working set, and the zero totals for empty and warm-up-only weeks. It logs the original records through the base app and keeps the transition data disposable. A failure exits nonzero and reports the scenario, check phase, and expected and observed behavior.

Run the lifecycle regression checks with `node --test acceptance/workout-tracker/lifecycle.test.mjs`. They exercise data reuse, scenario isolation, and shutdown after errors using disposable launchers. The hanging launcher takes about 35 seconds to reach its readiness and shutdown deadlines.

## Build and deploy a tested revision

Prepare the workout reference and install the runner dependencies as described above. The local engine also needs `openspec` on your `PATH`, writable temporary storage, and a free loopback port. Use Node.js 20.3+ and a version of Node.js supported by your OpenSpec CLI. This milestone uses a prepared package and a trusted, independently supplied acceptance runner. It needs no model credentials.

From the repository root, keep the same `state_dir` for build, inspection, and deployment. The prepared package must contain an executable `start` launcher and its runtime assets. Use regular files and directories inside the package. The snapshot excludes the root `pb_data` directory. The runner has its own disposable app data.

```sh
state_dir="$(mktemp -d "${TMPDIR:-/tmp}/app-engine.XXXXXX")"
spec="$PWD/examples/workout-tracker/openspec/specs/workout-tracking/spec.md"
build_result="$(node engine/cli.mjs build --state-dir "$state_dir" --spec "$spec" \
  --package "$PWD/examples/workout-tracker/reference" \
  --runner "$PWD/acceptance/workout-tracker/check")"
printf '%s\n' "$build_result"
```

A passing build exits zero and returns JSON with `status: "passed"`, a `buildId`, a `revisionId`, a package digest, and the runner's `verification` result. The result includes the runner exit code and captured stdout and stderr. Invalid input exits 1 with `status: "invalid"` and strict OpenSpec diagnostics before a build is created. A failed build exits 1 with `status: "failed"`, its `buildId`, and failure details. Only a passing build has a `revisionId`.

Inspect an accepted build by its ID from any later invocation. Use the failed build's ID to retrieve the same diagnostic, including the scenario and expected and observed results for an assertion failure or available launcher output for startup failures. With `--spec`, the command writes the exact bytes accepted at submission to stdout.

```sh
build_id="$(node -p 'JSON.parse(process.argv[1]).buildId' "$build_result")"
node engine/cli.mjs inspect --state-dir "$state_dir" --build "$build_id"
node engine/cli.mjs inspect --state-dir "$state_dir" --build "$build_id" --spec
```

After a successful build, deploy its tested revision. The engine checks the stored package digest before startup. Deployment uses the stored snapshot and can proceed after the original candidate is removed. App IDs have up to 255 lowercase ASCII letters, digits, hyphens, or underscores and begin with a letter or digit. Substitute a free loopback port if 8090 is in use.

```sh
revision_id="$(node -p 'JSON.parse(process.argv[1]).revisionId' "$build_result")"
node engine/cli.mjs deploy --state-dir "$state_dir" --revision "$revision_id" \
  --app workout-demo --port 8090
```

The command runs in the foreground and prints JSON with `status: "ready"`, `appId`, `revisionId`, and `baseURL` after `/healthz` returns HTTP 200. It exits 1 with a diagnostic on startup failure or if the revision cannot be deployed. Open the reported URL. The workout history starts empty, including the week of 2026-11-30 used during verification. Log a set for 2026-12-01 and stop the deployment with Ctrl-C or SIGTERM. Run the same deployment command again and select the same week. Its history contains the set exactly once. After stopping this deployment, use `--app second-workout` to start a separate empty app with the same revision. A forced kill of the controller can leave the app's `.running` guard in the state directory.

Run the package lifecycle checks from the repository root after preparing the package and installing the runner.

```sh
node --test engine/build.test.mjs engine/deploy.test.mjs engine/package.test.mjs engine/validate.test.mjs \
  acceptance/workout-tracker/engine-*.test.mjs acceptance/workout-tracker/lifecycle.test.mjs
```

The checks exercise strict submission validation, retained build evidence, the independent runner, and deployment across fresh CLI invocations. The workout checks include the known warm-up defect, a failed launcher, a first deployment after candidate removal, and record retention and isolation across app IDs.

### Apply a tested update

Use an existing app ID and a passing update built from its current revision. Stop the app with Ctrl-C or SIGTERM and wait for it to exit. Use the same state directory and a free loopback port.

```sh
node engine/cli.mjs deploy --state-dir "$state_dir" --revision "$update_revision" \
  --app workout-demo --port 8090 --expected-base "$revision_id"
```

The command starts the tested update with the existing app data and reports `status: "ready"` with the update's revision ID. A stale request exits 1 and writes JSON with `status: "conflict"`, `appId`, `expectedBase`, and `currentRevision` to stderr. A request for a running app whose current revision still matches the expected base receives a busy diagnostic. To restart a successful update, use its revision ID with the ordinary deploy command.

The engine needs free space for one copy of the stopped app's data during an update. If the new package fails to start before the revision is committed, the engine restores the prior data and reports the startup failure.

#### Recover an interrupted update

A forcibly stopped deployment controller can leave the app's guard and update journal in place. Check the process list for the deployment controller and its PocketBase process. Use the app's exact data directory to identify the PocketBase process, then confirm that both have stopped before removing the guard. The next deployment resolves the journal under a new guard before opening the database.

```sh
app_id=workout-demo
app_dir="$state_dir/apps/$app_id"
rmdir "$app_dir/.running"
current_revision="$(cat "$app_dir/revision")"
node engine/cli.mjs deploy --state-dir "$state_dir" --revision "$current_revision" \
  --app "$app_id" --port 8090
```

If the recorded revision is still the base, the command restores the backup and starts the base. If the marker names the updated revision, the command starts it with the migrated data. An unreadable or inconsistent journal produces a recovery diagnostic before startup. Keep the journal and app data for inspection in that case.

## Generate and verify a package

Generation requires macOS with `/usr/bin/sandbox-exec`, Node.js 22.13+ with npm, the OpenSpec CLI on `PATH`, Python 3.8+, and writable temporary storage. Install the browser and MCP dependencies under [Check a workout package](#check-a-workout-package), then run `npm ci` at the repository root. The engine downloads the pinned PocketBase and HTMX releases with curl and verifies their SHA-256 digests. For an offline runtime install, set `APP_ENGINE_RUNTIME_ASSETS` to a directory containing the pinned PocketBase archive for your platform and the pinned `htmx.min.js`. See the exact filenames and hashes in the [runtime pins](engine/package-assets/pins.json) and [release preparation script](engine/package-assets/prepare.py).

Run the deterministic suite after also preparing the workout reference. This suite uses scripted builder outputs and exercises real candidate startup, browser and MCP checks, bounded repair, and deployment. It needs no model service or credentials.

```sh
node --test engine/*.test.mjs acceptance/workout-tracker/*.test.mjs
```

For the opt-in live run, start oMLX with Qwen3.8 available through its local OpenAI-compatible endpoint. In an ignored `.env.milestone3.local` file, set the model ID reported by your server and add its API key. [oMLX setup](https://github.com/jundot/omlx#getting-started)

```dotenv
APP_ENGINE_PROVIDER=omlx
APP_ENGINE_MODEL=Qwen3.8-27B-4bit
APP_ENGINE_MODEL_BASE_URL=http://127.0.0.1:8000/v1
OMLX_API_KEY=
```

The engine also accepts `APP_ENGINE_PROVIDER=openai`, a model with tool support in `APP_ENGINE_MODEL`, and `OPENAI_API_KEY`. The OpenAI provider sends the build inputs to the OpenAI API.

Use the optional settings in [.env.example](.env.example) to control reasoning effort, sampling, output length, and planning, implementation, and repair limits. `APP_ENGINE_MODEL_EXTRA_BODY` accepts a JSON object with provider-specific generation options. Review that value when selecting a different provider.

The [live verification record](openspec/changes/generate-app-package/evidence.md#live-verification) captures the exact settings and outcomes of the observed oMLX runs.

Run generation from the repository root. The workspace starts empty. The model receives the accepted spec, pinned stack guidance, and generic package contract. The existing workout runner checks the generated app with its own disposable data.

```sh
state_dir="$(mktemp -d "${TMPDIR:-/tmp}/app-engine-generated.XXXXXX")"
node --env-file=.env.milestone3.local engine/cli.mjs generate --state-dir "$state_dir" \
  --spec "$PWD/examples/workout-tracker/openspec/specs/workout-tracking/spec.md" \
  --runner "$PWD/acceptance/workout-tracker/check-with-transport" --max-repairs 10 \
  > "$state_dir/generation.json"
cat "$state_dir/generation.json"
```

The example allows ten repairs. Omitting `--max-repairs` allows two repairs and up to three verification attempts. A passing build exits zero and records the five workout and transport checks under `verification.stdout`, along with its `buildId`, `revisionId`, and package digest. A failed build exits 1. Inspect its ID to find the failed stage, runner output, and attempts. A result with `status: "needs-clarification"` includes the builder's question.

```sh
build_id="$(node -p 'require(process.argv[1]).buildId' "$state_dir/generation.json")"
node engine/cli.mjs inspect --state-dir "$state_dir" --build "$build_id"
node engine/cli.mjs inspect --state-dir "$state_dir" --build "$build_id" --spec
```

Inspection shows the model and input versions, design and task paths, and each attempt's retained source and verification result. The paths are relative to `$state_dir/builds/$build_id`. Invalid submissions return strict diagnostics before the engine assigns a build ID.

Deploy a passing revision using a free loopback port. The app reports `status: "ready"` and opens with empty history. Stop it with Ctrl-C.

```sh
revision_id="$(node -p 'require(process.argv[1]).revisionId' "$state_dir/generation.json")"
node engine/cli.mjs deploy --state-dir "$state_dir" --revision "$revision_id" \
  --app generated-workout --port 8090
```

### Build from an existing revision

Use the generation prerequisites and provider configuration above. Set `provider_env` to the path of your ignored provider configuration file, `state_dir` to the directory containing the passing generated base, and `revision_id` to that revision ID. For a fresh trial, use a separate state directory with a copy of the base build artifacts and an unused app ID. The trusted runner receives `--package` for the candidate and `--base-package` for the base.

```sh
node --env-file="$provider_env" engine/cli.mjs revise --state-dir "$state_dir" \
  --base-revision "$revision_id" --runner acceptance/workout-tracker/check-update \
  --spec examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md \
  > "$state_dir/update.json"
```

A passing workout update exits zero and records eight `PASS` lines under `verification.stdout`. The build result identifies the base revision and its package and source digests. Use `inspect --build` to retrieve the attempts and diagnostics or add `--spec` to retrieve the accepted update submission. An unavailable base, a base with no retained source, or a mismatched digest produces a setup diagnostic and exits 1 before model work.

Once the build reaches planning, `inputs.baseSpec` points to a retained copy of the base spec relative to the build directory. A submitted plan adds `interfaceChanges` and `migration` to the record so the caller can review what the update changes and how it handles existing data.

### Verify the update on a used app

Deploy the base to a fresh app ID and [log the three workout sets](#run-the-workout-reference-package) dated 2026-12-01. Confirm three history rows and a weekly total of two. Stop the base and build the update with the command above. Read `revisionId` from `update.json` and [apply the tested update](#apply-a-tested-update) to that same app ID with the original revision as `--expected-base`.

The upgraded app shows the same history, weights and total. The new table lists one working set each for squat and row. Call `weeklyTotals` over MCP for 2026-11-30 and check `structuredContent` for `{"workingSets":2,"workingSetsByExercise":{"squat":1,"row":1}}`. While the update is serving, repeat the conditional deployment with the old base and confirm the conflict names the running revision. Restart with ordinary deployment of the new revision and check the history and breakdown again.

## Validate the specifications

With the OpenSpec CLI on your path, run these commands from the repository root. Each prints the name of the validated spec or change and exits zero on success.

```sh
openspec validate app-build --type spec --strict --no-interactive
openspec validate establish-reference-package --type change --strict --no-interactive
openspec validate prove-package-lifecycle --type change --strict --no-interactive
openspec validate generate-app-package --type change --strict --no-interactive
openspec validate revise-used-app --type change --strict --no-interactive
openspec validate serve-agent-apps --type change --strict --no-interactive
(cd examples/workout-tracker && openspec validate workout-tracking --type spec --strict --no-interactive)
(cd examples/workout-tracker/revisions/by-exercise && openspec validate workout-tracking --type spec --strict --no-interactive)
```

The example has its own OpenSpec root so it can be submitted as input to the engine. These checks validate the documents' structure. The milestones add executable checks against a running package. [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec/blob/main/docs/cli.md)
