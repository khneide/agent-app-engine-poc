# Build and deploy a local revision

## Build inputs and lineage

Use a local `revise` entry point with a required base and the existing generation workflow. The caller supplies the complete revised spec, independent runner, and optional repair limit. The milestone 3 `generate` command still starts with empty source.

```sh
node engine/cli.mjs revise --state-dir "$state_dir" --base-revision "$base_revision" \
  --spec examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md \
  --runner acceptance/workout-tracker/check-update
```

Validate and retain the submitted bytes first. Then resolve the published base, verify its package digest, and locate its passing source using the build record's `packageAttempt`. Existing Milestone 3 builds already have the attempt number and source digest. A prepared-only build has no verified source. Report a setup diagnostic for an unusable base before model work.

Copy the app-owned source snapshot from the passing attempt into the new workspace and check the copy against the recorded source digest before planning. The planner needs read access to that source and to both accepted specs. Implementation and repair may edit only the new source copy. Adapt the initial-build prompt that currently tells the model to start from empty source. Keep runtime assets, live data, independent checks, and the reference tree outside the builder's inputs.

Make the parent revision, package and source digests, and both accepted specifications available through build inspection. Have the update plan identify changes to client-visible operations and describe how existing data is handled. For the [workout change](../../../examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md), both counts can be computed from stored sets. When a change needs to transform records, describe that transformation and ship a new versioned migration with the package. Preserve migrations already applied by the base.

## Verification before publication

Extend the trusted runner invocation for update builds with `--base-package <dir>` alongside `--package <dir>`. Give it two engine-owned launcher directories in the existing sandbox, each bound to its own package and authorized for the same disposable data root. Both launchers must support the existing graceful shutdown. Initial builds keep the single-package runner interface.

The runner creates the shared app data directory beneath its temporary directory. After it stops the base, it starts the candidate with that same path. Each attempt uses a new temporary root. The verifier checks the base package against its published digest before and after the runner, then records the verified digest with the attempt.

The workout update runner executes all five `check-with-transport` checks on the candidate. In a separate scenario it starts the base, logs the three specified sets through its browser UI, confirms the base total, stops the base, and starts the candidate on that same disposable data directory. It checks exact history, weights, both summaries, and a restart before making any further writes. It then checks a second squat working set, an empty week, and a week containing only warm-ups. Each repair repeats the full sequence with fresh data. Keep runners and assertions independent of model edits. A failed upgrade is a failed verification attempt even if every fresh-install check passed.

## Applying the tested package

Extend `deploy` with optional `--expected-base <id>`. To change an existing app's revision, require the requested revision's recorded parent and the app's current revision to both match this value. A plain deployment can still create an app or reapply its current revision. A conditional deployment requires an existing app. An unknown revision, a mismatched parent, or a changed package must produce an actionable diagnostic before startup.

```sh
node engine/cli.mjs deploy --state-dir "$state_dir" --app "$app_id" --port "$port" \
  --revision "$new_revision" --expected-base "$base_revision"
```

The local CLI already owns a foreground process and a per-app running guard. For a matching update the operator gracefully stops that process, then invokes the conditional deployment on the same app ID. If the expected base is stale, return a nonzero exit and JSON with `status: "conflict"`, `appId`, `expectedBase`, and `currentRevision`, even when the newer app is running. A matching request for an app still serving its base returns the existing busy diagnostic. Reading the revision marker while busy can report a conflict, but only the comparison repeated under the exclusive guard authorizes an update. Two competing children of the same base cannot both commit.

Under the guard, preserve a recoverable copy of the stopped app's entire data directory before the candidate can run migrations. Start the exact tested package with the app's usual data path. Commit the revision marker atomically after readiness and before reporting success. If startup or commit fails, stop the candidate, restore the prior data and marker, and report the diagnostic. Retain recovery information if interrupted between these steps so a later deployment cannot silently open partially migrated data. A successful update can be stopped and reapplied by ordinary deployment of the new revision. Repeating a conditional request with the old base reports the current revision and has no side effects.

Publish the complete data backup and its base and target revision IDs together by renaming the staging directory to `.update`. The revision marker is the commit point. Recovery with the base marker switches the full backup back to the usual data path. Recovery with the target marker retains the migrated data and cleans the journal. Move a settled journal out of the active name before deleting its files so cleanup can be interrupted. If a forced interruption leaves the running guard, the operator confirms that the controller and package have stopped before clearing it. The next deployment then recovers under the guard. [Recovery procedure](../../../README.md#recover-an-interrupted-update)

## Exit evidence

Use a scripted builder and real packages for deterministic tests. Include a candidate that passes clean-install checks and fails on base-created records, a stale sibling update while the winner is serving, and a startup failure after a data change. The live trial starts with a model-generated base. Use the [Milestone 3 passing build](../generate-app-package/evidence.md#mcp-transport-verification) if its verified package, source and accepted spec are available, or generate a base using the README procedure. Use a fresh target app and enter the records through the UI. Record both revision IDs and digests, attempts, compatibility results, and observations from the upgraded deployment. The live trial must pass without hand-editing the generated app.
