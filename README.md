# Agent App Engine — local proof of concept

A local proof of concept that turns behavior specs into PocketBase + HTMX apps, checks them through a browser and MCP, and deploys tested updates over existing data. The engine runs as a single-user service on your machine.

In a recorded trial, Hermes submitted a spec for an **Ink Swatch Log**, deployed a generated app, and saved Harbor Teal through MCP. A fresh chat retrieved the record after the engine restarted. An updated app then filtered the same record by color family. The engine stopped an earlier update at verification planning because the draft omitted the upgrade check over existing data. [Creation and write](openspec/changes/serve-agent-apps/evidence.md#live-hermes-creation-and-write) · [Restart, planner correction, and revision](openspec/changes/serve-agent-apps/evidence.md#live-hermes-restart-and-revision)

The updated app returned this result for the teal family.

    {"items":[{"inkName":"Harbor Teal","colorFamily":"teal"}]}

## Run the workout reference package

This hand-built reference runs on macOS or Linux (ARM64 or x86-64). You need Python 3.8+, curl, a browser, and network access to GitHub for the initial downloads. The demo uses no model, API key, or account. To generate a new app after trying it, use macOS with `/usr/bin/sandbox-exec` and a [configured model provider](#generate-and-verify-a-package).

From a checkout of this repository, prepare the reference package. The script verifies both downloads against pinned SHA-256 digests and prints “Prepared PocketBase 0.40.6 and HTMX 4.0.2” with the platform. [PocketBase release](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) · [HTMX release](https://github.com/bigskysoftware/htmx/releases/tag/v4.0.2)

```sh
package="$PWD/examples/workout-tracker/reference"
"$package/prepare"
```

Keep the following commands in the same shell. Start the app on free loopback port 8090 with disposable data. The readiness check prints `{"status":"ok"}` once migrations have run.

```sh
data_dir="$(mktemp -d "${TMPDIR:-/tmp}/workout-data.XXXXXX")"
base_url=http://127.0.0.1:8090
start_workout() {
  "$package/start" --port 8090 --data-dir "$data_dir" &
  app_pid=$!
  curl -fsS --retry 29 --retry-delay 1 --retry-connrefused --retry-max-time 30 "$base_url/healthz"
}
start_workout
```

Open the [workout tracker](http://127.0.0.1:8090/) and log these three sets for **2026-12-01**. Choose **Log set** after each entry.

| Exercise | Repetitions | Set type | Weight |
| --- | ---: | --- | --- |
| Squat | 5 | Working | 60 kg |
| Row | 8 | Working | 30 kg |
| Squat | 10 | Warm-up | Leave blank |

Under **Week starting**, select **2026-11-30** and choose **View week**. The history shows three rows and **Working sets** shows **2**. The week of **2026-12-07** is empty and shows **0**.

Check the same total over MCP. These commands initialize a Streamable HTTP client, discover `weeklyTotals`, and call it for the week you just viewed. The last response includes `structuredContent` with `{"workingSets":2}`.

```sh
workout_mcp() {
  curl -fsS "$base_url/mcp" \
    -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' \
    -H 'MCP-Protocol-Version: 2025-11-25' \
    --data-binary "$1"
}
workout_mcp '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"workout-demo","version":"1"}}}'
workout_mcp '{"jsonrpc":"2.0","method":"notifications/initialized"}'
workout_mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
workout_mcp '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"weeklyTotals","arguments":{"weekStarting":"2026-11-30"}}}'
```

Stop the app and start it again with the same data directory.

```sh
kill -TERM "$app_pid"
wait "$app_pid"
start_workout
```

Reload the browser and select **2026-11-30** again. The same three rows and their weights are present. Repeat the last MCP command and confirm the working-set total is still **2**. When finished, stop the app to release port 8090.

```sh
kill -TERM "$app_pid"
wait "$app_pid"
```

Keep the data directory to reopen the demo later, or remove that disposable directory after shutdown.

## Project guide

The submitted workout spec, the independent runner, and the engine deployment code are separate. The runner caught a broken package reporting three working sets when one of the three rows was a warm-up. [Submitted workout spec](examples/workout-tracker/openspec/specs/workout-tracking/spec.md) · [Independent acceptance runner](acceptance/workout-tracker/) · [Deployment implementation](engine/deploy.mjs) · [Warm-up defect](openspec/changes/establish-reference-package/evidence.md#warm-up-counting-defect)

| Document | Use it to answer |
| --- | --- |
| [PoC brief](docs/poc.md) | What is the experiment trying to prove? |
| [Decision log](docs/decisions.md) | Which choices are settled, proposed, or deferred? |
| [Engine design](docs/engine-design.md) | How does the agent-facing service fit together? |
| [Development process](docs/development.md) | How were the milestones verified? |
| [Engine OpenSpec](openspec/specs/app-build/spec.md) | What behavior does the service owe its callers? |
| [Agent instructions](AGENTS.md) | How should a coding agent work in this repository? |
| [MIT license](LICENSE) and [third-party notices](THIRD-PARTY-NOTICES.md) | How can I reuse the source and vendored skills? |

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

For the macOS deterministic checks, use Node.js 24.15.0 with npm 11.12.1 and OpenSpec 1.17.0. Use the native SQLite CLI with JSON support (for example, `/usr/bin/sqlite3`). Prepare the workout reference, install the acceptance dependencies and their Chromium shell, and run `npm ci` and `npx playwright install --only-shell chromium` at the repository root. Run the [specification validations](#validate-the-specifications) and `python3 clients/chatgpt/test-package-skill.py` for the three client packaging checks.

Run the deterministic suite from the repository root. This suite uses scripted builder outputs and exercises real candidate startup, browser and MCP checks, bounded repair, and deployment. It needs no model service or credentials.

```sh
node --test engine/*.test.mjs acceptance/workout-tracker/*.test.mjs
```

The swatch row test saves swatches in a disposable PocketBase database. It verifies that the Aurora Black row shows the rendered Delete label and a visible chip with background `#1c1c1e`, then confirms that candidates with defective labels or chips fail verification. [Swatch row fixture](acceptance/ink-swatch-log/visible-row/openspec/specs/ink-swatch-log/spec.md)

For the opt-in live run, start oMLX with a model that supports tool calls. In the ignored `.env.milestone3.local` file, set `APP_ENGINE_MODEL` to the exact ID advertised by `GET /v1/models` and add your oMLX API key. The example uses Qwen4. [oMLX setup](https://github.com/jundot/omlx#getting-started)

```dotenv
APP_ENGINE_PROVIDER=omlx
APP_ENGINE_MODEL=Qwen4-35B-A3B-oQ4e-mtp
APP_ENGINE_MODEL_BASE_URL=http://127.0.0.1:8000/v1
APP_ENGINE_MODEL_REASONING_EFFORT=high
OMLX_API_KEY=
```

After changing the model, restart the service with the same `--state-dir`. New builds use the selected model for verification planning, implementation planning, coding, and repair. Existing deployments continue to use their verified packages.

The engine also accepts `APP_ENGINE_PROVIDER=openai`, a model with tool support in `APP_ENGINE_MODEL`, and `OPENAI_API_KEY`. The OpenAI provider sends the build inputs to the OpenAI API.

Use the optional settings in [.env.example](.env.example) to control reasoning effort, sampling, output length, and planning, implementation, and repair limits. `APP_ENGINE_MODEL_EXTRA_BODY` accepts a JSON object with provider-specific generation options. Review that value when selecting a different provider.

To try a different effort for repairs, prefix the generation command below with `APP_ENGINE_REPAIR_REASONING_EFFORT=medium`. For a service run, set that variable in its ignored environment file before starting it. A missing or empty setting makes repairs inherit `APP_ENGINE_MODEL_REASONING_EFFORT` or the provider default. Use an effort supported by the configured model. [Maintainer repair benchmark with historical inputs](openspec/changes/serve-agent-apps/repair-benchmark.md)

For oMLX, the engine requests up to 32,768 output tokens per model call, shared between reasoning and the response. The Qwen example uses high effort and leaves the thinking budget to the model. Each call can run for up to one hour. Planning and repair each allow 90 minutes, and implementation allows two hours. To override these deadlines, set the corresponding timeout variables in the engine environment and restart the service.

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

Full inspection also includes `modelCalls` on builds that reached a Mastra model. Each entry records the verification planning, verification correction, design, implementation, or repair stage, the provider and model, elapsed milliseconds, and success or error. Planning attempt numbers count the independent planner's drafts. Implementation and repair attempt numbers identify the candidate's upcoming verification attempt. The sent reasoning effort and provider-reported input, output, cache, and reasoning token counts appear when available. The MCP `get_build` full view includes the same measurements.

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

### Maintainer replay of the Ink Swatch Log color fix

Use the [generation prerequisites](#generate-and-verify-a-package), Chromium from `npx playwright install --only-shell chromium`, and `sqlite3` with JSON support. This maintainer experiment requires the archived passing package and source from the December 3 Hermes hand test. No model provider is needed.

From the repository root, set `archived_state` to the state directory holding that build and `base_id` to the build ID from the private archive. Copy its build artifacts into a fresh state directory and run the revision. The runner creates its own disposable swatches.

```sh
: "${base_id:?Set base_id to the build ID from the private archive}"
trial_state="$(mktemp -d "${TMPDIR:-/tmp}/ink-swatch-colors.XXXXXX")"
mkdir "$trial_state/builds"
cp -R "$archived_state/builds/$base_id" "$trial_state/builds/"
node examples/ink-swatch-log/revisions/family-colors/revise.mjs "$trial_state" "rev-$base_id" \
  > "$trial_state/update.json"
```

A passing result records the tested `revisionId` and three `PASS` lines in `verification.stdout`. The checks cover the named colors, duplicate names, a restart and upgrade with original record IDs, and the palette limit. The browser shows a notice when an unlisted family has no assignment after all 24 colors are taken. For a managed app on this exact base, the same build command can use its original state directory to publish a compatible revision. Apply it separately with `deploy_app` and `expectedBase` set to the live base.

## Serve builds over MCP

Use macOS with `/usr/bin/sandbox-exec`, Node.js 22.13+ with npm, Python 3.8+, writable temporary storage, and `openspec` on `PATH`. Run `npm ci` at the repository root and configure a model provider in an ignored environment file. Generation uses curl to fetch pinned runtime assets unless you supply `APP_ENGINE_RUNTIME_ASSETS`. For specs with browser scenarios, also run `npx playwright install --only-shell chromium` from the repository root. [Provider configuration and runtime assets](#generate-and-verify-a-package)

Start the service from the repository root. The state directory holds accepted specs, frozen checks, and verified packages under `builds/`, the managed app catalog under `app-catalog/`, and deployed revisions and user records under `apps/`. Save the path and reuse it on restart. Use a private, writable directory and substitute a free port if 8787 is in use.

```sh
service_state="$(mktemp -d "${TMPDIR:-/tmp}/app-engine-service.XXXXXX")"
node --env-file=.env.milestone3.local engine/cli.mjs serve --state-dir "$service_state" --port 8787
```

The service prints `{"status":"ready","url":"http://127.0.0.1:8787/mcp"}` and waits for Streamable HTTP MCP requests on loopback. Connect a client using the URL it prints. On a fresh state directory, `list_apps` returns `{"apps":[]}`.

Call `submit_build` with `spec` as a complete OpenSpec document. A valid submission returns `status: "accepted"` and a `buildId` while generation runs. Invalid input returns diagnostics. Supply the live `baseRevisionId` for a revision.

To extend a published spec and preserve its existing requirements, use `appendToBase` with `baseRevisionId` and omit `spec`. Pass new, distinctly named `### Requirement:` blocks with scenarios as `appendToBase.requirements`. Optionally pass replacement Purpose prose as `appendToBase.purpose`. The service preserves the existing requirement and scenario blocks byte for byte and strictly validates the complete document. Submit a complete `spec` when you need to edit existing requirements.

Reuse `requestId` when retrying identical submission inputs and choose a new one after correcting them. Stop the service with Ctrl-C or SIGTERM. It finishes accepted builds before exiting.

Poll `get_build` with the `buildId` and `view: "summary"` to see the status, stage, and attempt count when available. A passing build gives the tested `revisionId` and verification counts when available. A clarification gives the question. A failed build identifies the failed stage and includes up to three planning diagnostics or failed checks with bounded excerpts. A failed check shows its scenario and failing action, including expected and observed values where available. For a failed MCP result assertion it also shows the source operation, array length, and result preview if the verifier recorded them. Use `diagnosticCount` and `verification.failedScenarioCount` to see how many issues were recorded.

Use `view: "full"` or omit `view` for the complete stored build record, including attempt history and runner output. Add `includeSpec: true` to either view to retrieve the exact accepted OpenSpec. The record is also available through the local [inspect command](#generate-and-verify-a-package).

The independent planner gets one correction under the same build ID and planning deadline. The service requests edits to the affected entries when it can isolate them. A draft with no safe edit location or a reply with invalid JSON, a mismatched schema, or missing or truncated output uses a complete replacement. When planning fails, build inspection identifies the affected planning or correction stage and the issue. Full inspection retains the adapter call's actual outcome, so HTTP 200 can appear alongside a planning-response diagnostic. Provider request and deadline failures have separate diagnostics.

Under `builds/<buildId>/verification-planning/` in the state directory, `rejected-*.json` retains diagnostics and drafts admitted by the planner when available. `correction-request-2.json` contains the corrective request. `correction-2.json` contains the admitted response or a sanitized diagnostic if the attempt failed before a response was available. The service omits the raw content of unusable replies from its evidence and from the replacement request.

Derived browser checks can compare RGB hex colors with computed styles and compare table data rows with expected cell values, order, and count. For example, a scenario can state that the page shows exactly two ordered rows, that each row shows its name beside its category, and that each name renders in a specific hex color. The build reports missing browser assertions during verification planning and reports a candidate's observed colors or rows when the rendered result differs.

When a derived MCP result assertion fails, the build record identifies the operation and call that supplied the result. The builder receives the failing path, its expected and observed values, and a short preview of the surrounding return value. If the path points to or passes through an array, the diagnostic also gives its total length.

After a build passes, call `deploy_app` with the passing `revisionId`, a new `appId`, and an optional display `name`. A ready deployment returns the app identity and a `browserURL` when its package declares a browser surface. Use `list_apps` to find named apps and `describe_app` to see the current revision, build ID, and declared surfaces. A graceful restart stops and reopens managed apps from the same state directory. Loopback browser URLs can change after restart. When applying an update, use the same app ID and pass the live revision as `expectedBase`. If startup fails, the service reports the failure and attempts to resume the prior revision with its restored data.

`describe_app` also returns live operation names, descriptions, schemas, and read or write effects. Pass the `appId`, operation name, and matching `arguments` to `query_app` for reads or `change_app_data` for writes. Include a `requestId` on writes. Successful calls return `status: "ok"` and the app result under `result`. An app with only a browser surface has an empty operation list. The service validates operation calls against the app's current schema, so a revision takes effect on the existing connection.

If a write reply is lost, retry with the same app, operation, arguments, and request ID. The app stores its receipt with the change and returns the original result, including after a service restart. A different valid write using the same request ID returns `status: "conflict"` with `code: "request-id-conflict"`. Writes through the gateway require the app operation to declare replay support.

Run `node --test engine/service.test.mjs` to exercise the loopback MCP entry point with deterministic planner and builder responses. The tests check passing generation and updates, preservation of accepted requirements and checks in an additive update, correction of an incomplete revision plan, replay and conflict, clarification and resubmission, recovery after interruption, and summary and full inspection of retained evidence.

After preparing the workout reference and installing the [acceptance dependencies](#check-a-workout-package), run the [full deterministic test suite](#generate-and-verify-a-package). Its service acceptance tests cover restart, app isolation, a stale update, restoration after a failed migration, schema validation, and durable write receipts against real PocketBase packages. For the SQLite diagnostic checks, use a native `sqlite3` with JSON support on `PATH`.

### Connect ChatGPT through a private tunnel

Use a ChatGPT workspace that permits custom MCP apps and their write actions. Create or select a Secure MCP Tunnel in Platform tunnel settings and associate it with that workspace. Creating a tunnel requires Tunnels **Read** and **Manage** permissions. Selecting the tunnel and running its client require **Read** and **Use**. Install `tunnel-client` from the official release and run it on the host that can reach the loopback gateway. [Tunnel settings](https://platform.openai.com/settings/organization/tunnels) · [Tunnel client releases](https://github.com/openai/tunnel-client/releases/latest) · [Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

Export the tunnel runtime key as `CONTROL_PLANE_API_KEY` and set `CONTROL_PLANE_TUNNEL_ID` to your tunnel ID. The key authenticates the tunnel client to OpenAI. The gateway expects no application credential. In a second terminal, initialize a named no-auth profile using the URL printed by the service, check the profile, and leave the client running.

```sh
tunnel-client init --sample sample_mcp_remote_no_auth --profile app-engine \
  --tunnel-id "$CONTROL_PLANE_TUNNEL_ID" --mcp-server-url http://127.0.0.1:8787/mcp
tunnel-client doctor --profile app-engine --explain
tunnel-client run --profile app-engine
```

When the tunnel is ready, open ChatGPT on the web. In **Plugins**, select **Add custom MCP server**, choose **Tunnel** under **Connection**, and select your tunnel. Choose **No authentication**, review the connection, and create one plugin. Its tool list should show `submit_build`, `get_build`, `deploy_app`, `list_apps`, `describe_app`, `query_app`, and `change_app_data`. Use this registration for the private skill package below. [ChatGPT custom MCP setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)

### Package the ChatGPT skill

With Python 3.8 or newer, run this command from the repository root. It prints the path of a new ZIP containing the root `plugin.json`, the design skill, and both examples.

```sh
skill_output="$(mktemp -d "${TMPDIR:-/tmp}/app-engine-skill.XXXXXX")"
python3 clients/chatgpt/package-skill.py archive "$skill_output/agent-app-engine.zip"
```

For the private ChatGPT setup, set `registered_app_id` to the app ID from the plugin URL. The local package command accepts the `plugin_asdk_app_…` value from the URL and writes the matching `asdk_app_…` ID in `.app.json`.

```sh
python3 clients/chatgpt/package-skill.py private "$skill_output/agent-app-engine" \
  --app-id "$registered_app_id"
```

Add the resulting folder to a local marketplace and install it in ChatGPT desktop. Its manifest references the one registered gateway as `app-engine`. The ZIP is a standalone skill package. Use the folder for the private connection because the public upload does not import existing private app registrations. [Local plugin setup](https://developers.openai.com/plugins/build/plugins#create-and-test-a-plugin-locally-with-an-mcp-server) · [App reference validation](https://developers.openai.com/plugins/deploy/submission-errors#mcp-server-reference-errors)

Run `python3 clients/chatgpt/test-package-skill.py` to check reproducible archives, the bundled examples, and the private app mapping.

### Use the skill with Hermes

Install Hermes and make `hermes` available on `PATH`. From the repository root, use a disposable profile and the gateway URL printed by `serve`. The example uses port 8787. Export the local model name, base URL, and provider credential in this shell. This example uses the oMLX variables from [Generate and verify a package](#generate-and-verify-a-package). The profile references those variables without storing their values.

```sh
consumer_state="$(mktemp -d "${TMPDIR:-/tmp}/app-engine-hermes.XXXXXX")"
export HERMES_HOME="$consumer_state/profile"
export HERMES_GATEWAY_LOCK_DIR="$consumer_state/gateway-lock"
mkdir -p "$HERMES_HOME/skills" "$consumer_state/work"
cp -R clients/chatgpt/skills/design-app "$HERMES_HOME/skills/"
cat > "$HERMES_HOME/config.yaml" <<'YAML'
model:
  provider: custom
  default: "${APP_ENGINE_MODEL}"
  base_url: "${APP_ENGINE_MODEL_BASE_URL}"
  api_key: "${OMLX_API_KEY}"
mcp_servers:
  app_engine:
    url: http://127.0.0.1:8787/mcp
YAML

hermes mcp test app_engine
hermes chat --in "$consumer_state/work" -t skills,mcp-app_engine
```

The MCP test discovers the seven gateway tools. In a fresh chat, give Hermes an ordinary creation or revision request with a concrete example. Hermes can discover the installed `design-app` skill and use the single local MCP connection for the resulting build and deployment. Use the same gateway URL and profile when opening another conversation. Give each side of a skill comparison a separate profile.

To repeat the paired consumer comparison, use the engine and Hermes prerequisites above, Chromium for verification, and `sqlite3` for an independent read of each app's records. Run the following from the repository root with a new output directory and your ignored oMLX configuration file.

```sh
mkdir -p .data
node --env-file=.env.milestone3.local acceptance/hermes/compare-skill.mjs .data/milestone5-comparison-new
```

The command starts disposable loopback gateways and fresh profiles for both skill conditions and records exact prompts, tool events, submitted specs, and before and after records. The comparison observes build acceptance and holds model generation during the conversations. Append case names to select which ones to run. The original cases are `direct`, `suggest`, `existing`, `clear`, `ambiguous`, and `revision`. The `browser-url`, `headless-show`, and `headless-browser` cases exercise opening a live app, viewing saved records through chat, and requesting a browser page for the same app. For the additive `revision` and `headless-browser` cases, `observed.json` records whether each submission used the live base revision and which base requirement or scenario blocks lacked a verbatim match. Add `--preload-skill` to test the skill's guidance with automatic discovery taken out of the experiment.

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
(cd examples/ink-swatch-log/revisions/family-colors && openspec validate ink-swatch-log --type spec --strict --no-interactive)
(cd acceptance/ink-swatch-log/visible-row && openspec validate ink-swatch-log --type spec --strict --no-interactive)
```

The example and acceptance submissions have their own OpenSpec roots so they can be submitted as input to the engine. These checks validate the documents' structure. The milestones add executable checks against a running package. [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec/blob/main/docs/cli.md)
