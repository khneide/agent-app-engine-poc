# Milestone 2 implementation tasks

## 1. Validate and preserve submissions

- [x] 1.1 Implement independently callable strict validation of a submitted spec document. Exercise the build entry point with a malformed requirement and assert that it returns the validator's diagnostic before any candidate or model work.
- [x] 1.2 Persist an accepted build and expose lookup by build ID. Submit a copy of the workout spec, edit the submitted file, then reopen the build in a fresh invocation and compare the retained bytes with the original.

## 2. Verify and publish the exact package

- [x] 2.1 Implement packaging of a prepared candidate into an engine-owned snapshot. Check that the snapshot launches after the original input copy is removed and that writable app data lives outside the package.
- [x] 2.2 Run the independent runner against that snapshot with disposable data. On success, publish the verified snapshot and persist its revision ID and check results. Retrieve the passing build by ID and verify the revision resolves to the package exercised by the runner.
- [x] 2.3 Exercise a copy with the known warm-up defect through the same build entry point. Assert that the failed build retains the scenario and expected and observed counts, and exposes no deployable revision. Exercise a failed launcher and retain its diagnostic as well.

## 3. Deploy and reapply a passing revision

- [x] 3.1 Implement local deployment and shutdown using a revision ID, target app ID, and the package launch contract. Check readiness and clean shutdown. A failed build ID or unknown revision must fail before a package is started.
- [x] 3.2 From a new invocation, deploy after removing the harness's original candidate copy. Verify the runner's populated week is empty in the live app, write one set through the browser, stop the app, and redeploy the same revision to the same target. Verify the original row and values appear exactly once.
- [x] 3.3 Deploy the same revision to a second app. Verify its history is empty for that week and the first app still has its one record. Run this check with fresh temporary engine state.

## 4. Reproduce the milestone

- [x] 4.1 Document prerequisites, invocation, expected output, and failure inspection for the local commands in the README. Run the lifecycle through its normal entry point from a clean checkout with the real reference package and runner. Record the revision and observed pass, failure, and redeployment results. [Clean-checkout evidence](evidence.md)
- [x] 4.2 Run the README strict validation commands and the milestone checks. Record any unverified behavior alongside the exit evidence. [Validation results](evidence.md)
