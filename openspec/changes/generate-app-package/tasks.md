# Milestone 3 implementation tasks

## 1. Connect generation to the build lifecycle

- [ ] 1.1 Extract single-candidate verification and passing revision publication from the prepared build path. Exercise both through the existing milestone 2 tests, including mutation detection and deployment of previously stored passing revisions.
- [ ] 1.2 Add the local generation entry point, finite repair option, and one build ID for the whole run. Inject a scripted builder for tests. Submit a malformed spec and assert strict diagnostics, zero builder calls, and zero runner invocations. Submit a valid spec and compare its retained bytes after editing the original.

## 2. Give the builder the inputs it needs

- [ ] 2.1 Create the per-build workspace and supply the accepted spec, stack skills, and generic package contract. Verify the writable source starts empty. Exercise the actual builder tool boundary and candidate execution boundary with harmless files standing in for the reference, check runner, and model credentials. Confirm the reference is unavailable and protected inputs remain intact.
- [ ] 2.2 Make pinned PocketBase and HTMX assets available through generic package preparation. Check the stack skills against the selected runtimes and record their revisions. Launch a candidate assembled from generated source and those assets after removing the workspace copy. Keep workout-specific paths and behavior in the example harness.
- [ ] 2.3 Pin the Mastra dependencies and implement the planning and coding workflow with one configurable builder agent. Persist the design, tasks, generated files, model identity, and skill inputs. Through the generation entry point, exercise a successful plan, a question that needs client clarification, and a provider error. Verify each outcome in a fresh inspection and check that credentials are absent from saved artifacts.

## 3. Verify candidates and exercise bounded repair

- [ ] 3.1 Snapshot each attempt, invoke the independent runner with disposable data, and persist its source and result under the build. Check first-pass success and publication of the exact passing digest. Reopen the build and deploy its revision after removing the builder workspace.
- [ ] 3.2 Feed the failed scenario and diagnostics back to the builder. Use fixed builder outputs to fail a real check and then pass it. Assert the repair received the failure, the full runner ran against fresh data, both attempts are inspectable, and only the passing candidate resolves for deployment.
- [ ] 3.3 Exercise zero repairs and exhaustion after one repair. Assert exact builder and verification attempt counts, retention of the final diagnostic, and absence of a deployable revision. Exercise an unavailable runner separately and return its infrastructure diagnostic.

## 4. Prove generation with a real model

- [ ] 4.1 Document prerequisites, local model configuration, and commands for both the deterministic suite and the opt-in live run. From a clean checkout, generate the workout app from its spec in an empty source workspace. Run the existing independent browser and MCP checks against the generated package, including restart and weekly counts. Inspect and deploy the passing revision through the existing commands. Record the declared inputs, model and runtime versions, attempts, results, digest, and revision. A first-pass success needs no induced live defect.
- [ ] 4.2 Run the README strict OpenSpec checks, prior lifecycle regressions, and deterministic generation checks. Record the live and deterministic results separately, along with any missing interface details learned during repairs and any unverified behavior. Complete the milestone only after the real model-generated package passes without manual edits.
