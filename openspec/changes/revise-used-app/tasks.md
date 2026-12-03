# Milestone 4 implementation tasks

## 1. Build from a verified parent

- [x] 1.1 Add `revise --base-revision` and reuse the generation workflow. After strict spec validation, resolve the passing package and copy the passing attempt's source by digest. Cover an existing Milestone 3 record, a missing or prepared-only base, and tampered package or source. Invalid inputs must reach neither the builder nor the runner.
- [x] 1.2 Give the update planner read access to the base source and both specs. Exercise the actual model tools and prompts with a scripted or mocked provider. Verify targeted edits and repairs preserve the parent, the initial generation path still starts empty, and fresh inspection reports lineage, accepted inputs, interface changes and migration intent.

## 2. Verify a real package transition

- [x] 2.1 Add the two-launcher runner contract for update verification. Exercise both sandboxed launchers with a shared disposable data directory and graceful stop. Preserve isolation, digest checks, per-attempt evidence and the existing single-package interface.
- [ ] 2.2 Add the independent workout `check-update` runner for the [revision-two spec](../../../examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md). Run the original five checks and the base-to-candidate scenario in the design. Assert every history value, both totals, exact per-exercise counts, the empty and warm-up-only cases, and accumulation after another working set.
- [ ] 2.3 Through the revision build entry point use scripted outputs to produce a passing update and a candidate that loses sight of base-created rows. Prove the latter passes fresh-install checks, fails upgrade verification, and publishes nothing at zero repairs. Permit one repair in a separate run and verify the full suite, new disposable data, and publication of only the passing digest.

## 3. Apply a revision to a used local app

- [x] 3.1 Implement the conditional deployment and CLI conflict result. Exercise fresh creation, ordinary reapplication, missing target, missing expected base on replacement, wrong parent, and competing updates. Keep the winning deployment running during the stale request and query it again at the same URL.
- [ ] 3.2 Protect the stopped app's data through migration and startup. Exercise a fixture with a versioned migration of an existing value, successful reapplication without a duplicate effect, and a failing startup that has already modified data. Reopen the previous revision and check its original records. Exercise interrupted recovery before allowing another deployment to write.
- [ ] 3.3 Run a deterministic end-to-end check through the CLI with two distinct revisions and one app ID. Enter the three sets under revision one, stop it, apply revision two, and verify the original rows, totals, and new breakdown before and after restart. Verify another app's data remains independent.

## 4. Record the live result

- [ ] 4.1 Document prerequisites, supported command syntax, observable outcomes, and diagnostics in the README. From a clean checkout, use a verified generated base and the revised workout submission for a live model update. Deploy to a fresh test app populated under the base and exercise the upgrade and stale conflict through the normal entry points.
- [ ] 4.2 Run the README strict validations and full deterministic suite. Record live and deterministic evidence separately, including the model, parent and child package and source digests, attempts, migration decision, and the results on pre-update data. Keep runtime artifacts in the build state.
