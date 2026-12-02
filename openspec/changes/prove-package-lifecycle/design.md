# Local package lifecycle

## Inputs and identities

Use a local entry point with a caller-selected state directory so a clean-checkout run can use temporary storage. The test harness supplies the client spec document, a prepared candidate directory, and the trusted acceptance runner independently. The engine can exercise all three without model credentials. The workout paths and assertions belong in the harness.

| Identity | What a later invocation must be able to find |
| --- | --- |
| Build ID | The accepted spec as submitted, verification status, runner output, and the revision ID on success. A failed build retains its diagnostic. |
| Revision ID | The complete package that passed, including the launcher, executable permissions, runtime, migrations, hooks, views, and static assets supplied by the package. |
| App ID | The target's durable data directory and the revision deployed there. Multiple apps may use the same revision. |

## Proposed implementation

1. **Validate and record.** Stage the submitted bytes in a temporary OpenSpec root and invoke strict validation for that document. Return structured diagnostics on rejection and stop before candidate or model work. On acceptance, save the same bytes under a build ID. Read subsequent results by that ID.
2. **Package and verify.** Take a private snapshot of the prepared candidate before running checks. Invoke the supplied runner with `--package <snapshot-directory>` and record its exit status and output with the build. The runner owns its disposable app data. A passing result makes the snapshot available for deployment if its paths, permissions, and file contents still match the digest computed before verification. A launcher or assertion failure leaves the build inspectable and publishes no revision. Publish the completed package and passing evidence through one atomic build record so interruption cannot expose a partial revision.
3. **Deploy and stop.** Resolve the passing revision and verify that its stored package still matches the published digest. Resolve the target app's data directory. Use the package's existing `start --port <port> --data-dir <absolute-directory>` contract, poll `/healthz`, and expose a way to stop the instance and wait for exit. Report startup failures to the caller. Reuse the same target directory on retry. Deployment performs no app-level writes and needs only the stored revision and the target, plus local runtime settings.

Keep validation, packaging, starting a package, and verification independently callable. The local entry point composes them. Use a local filesystem store for this experiment so results survive process exit and a developer can inspect the package and diagnostics after a failure. File layout and ID encoding are implementation details.

## Evidence

Use the [reference package and independent runner](../../../README.md#check-a-workout-package). For a failing candidate, use the [documented warm-up defect](../establish-reference-package/evidence.md#warm-up-counting-defect) in a disposable copy. For a passing candidate, remove the harness's temporary input copy after verification and deploy by revision ID from a fresh invocation. Check the same week the runner populated, write one identifiable set through the live app, then stop and redeploy. Verify the row and its values exactly once, and verify a second app using that revision starts empty.
