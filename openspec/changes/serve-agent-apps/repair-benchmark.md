# Repair reasoning replay

The December 4, 2026 replay used attempt 1 of the Hermes build for individual swatch deletion, a revision that adds individual deletion to the Ink Swatch Log. That candidate passed 13 of 26 frozen checks. The original build later passed on attempt 3 after two repairs.

Both replays started from the archived first attempt and used one repair followed by one complete verification run. Both used the same oMLX `Qwen4-35B-A3B-oQ4e-mtp` model, engine commit `f00e1dc34509ec89d3fa06fd4b5c1368b2c1e0d2`, 32,768 maximum output tokens per model call, zero provider retries, a 24-step repair limit, a 60-minute per-call deadline, and a 90-minute total repair deadline. The engine loaded provider credentials from the ignored local environment file. The harness varied only the reasoning value on repair requests. The first requests matched at SHA-256 `ae143abea5df46d8009d97eafa28475febf9e177551ecc984df834184b8bb32b` after removing the reasoning field. Later requests reflected each replay's own model responses and tool history.

## Replay from the retained build

Use a clean checkout of `f00e1dc34509ec89d3fa06fd4b5c1368b2c1e0d2` with the generation prerequisites from the [README](../../../README.md#generate-and-verify-a-package). The original build and its published base must still exist in the state directory. Keep scratch output private and use the pinned runtime assets. Run these steps for each effort in its own scratch build directory.

1. Copy the archived `spec.md` and `checks.json` into the scratch directory. Read the archived `build.json` and `attempts/1/result.json`. Resolve the base by calling `resolveRevisionBase(stateDir, record.baseRevisionId)` from `engine/build.mjs`. Verify the file and package digests below against the archive.
2. Call `createBuilderWorkspace({ buildDir: scratch, base })` from `engine/builder-workspace.mjs`. Replace all workspace source with the exact contents of the archived `attempts/1/source`. Confirm the source digest with `digestPackage(workspace.sourceDir)` from `engine/package.mjs`.
3. Load the local provider configuration with Node's `--env-file`. On the archived code, pass `env: { ...process.env, APP_ENGINE_MODEL_REASONING_EFFORT: effort }` to `createMastraBuilder` from `engine/mastra-builder.mjs` and invoke only `repair`. Pass the workspace, archived `interfaceChanges` and `migration`, `design.md` and `tasks.md` with trailing whitespace trimmed, and `failure: { attempt: 1, message: firstAttempt.message, verification: firstAttempt.verification }`. A fetch wrapper can record wall time and response `usage` from a clone, then return the original response to the provider adapter. Record the timing from before the repair invocation through verification. The current engine also accepts `APP_ENGINE_REPAIR_REASONING_EFFORT` and can return model-call measurements via `recordModelCall` on the repair invocation.
4. Call `createAttemptVerifier({ buildDir: scratch, checks: record.checks })` from `engine/generation-attempt.mjs`, then call the returned verifier once with `number: 1`, `sourceDir: workspace.sourceDir`, `basePackageDir: base.packageDir`, and `basePackageDigest: base.packageDigest`. Inspect the scratch `attempts/1/result.json` for the verification outcome. The verification run starts real packages with disposable data, including a base-to-candidate transition.

## Shared inputs

The SHA-256 digests below identify the archived inputs. Package and source digests use the engine's package-tree digest.

| Input | SHA-256 |
| --- | --- |
| Accepted spec | `f09dfe724208156410d8bd2c41ca0ce04a63c581cb239dd3d4b5d0a99028fea3` |
| Frozen acceptance checks | `e7615a289a0bc4a84e9bb62fe504ac3f7bdf8c57097813c95f1e579556249e44` |
| Initial candidate source | `b7beea7bd0f5ebe15e77a729913016b287b08caec5fbec43a91ff30b427ab85d` |
| Initial candidate package | `a6b543d55043bc288439f8131a70f4fa20884ece781a675bd8e1716b2bee2878` |
| Base package | `81169915fea2f3e888bad40e2ba17fffa17ea6a6af693d8ff4b9f51c190efcff` |
| Initial verification result | `3f2137c9036f9f7f35e543117916af85930fe4f0a06f0da92007daacf4388b60` |
| Design | `80c517e7dc3a39f8e7eda129230a7164056a79e278a6eda366c5bcb034b3a1d7` |
| Tasks | `23cef01fbbc48148d5bfc25ba1631bf32218c0165bec3791527596b39dcc28db` |

## Measurements

Token counts sum the provider's usage across all calls. Output includes reasoning. Repair time includes model calls and source tools. Wall time includes repair and verification.

| Effort | Model calls | Input tokens | Cached input tokens | Output tokens | Reasoning tokens | Repair | Verification | Wall time | Passed checks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| High | 8 | 124,897 | 97,179 | 22,947 | 20,379 | 289.462 s | 6.775 s | 296.237 s | 25/26 |
| Medium | 9 | 144,530 | 129,902 | 19,975 | 16,357 | 285.181 s | 49.942 s | 335.123 s | 17/26 |

Both candidates failed the unknown-ID deletion check. The tool returned a successful result with `deleted: false`, and the frozen check expected a tool error. That was the only high failure. Medium also failed browser delete confirmation and seven retained or transition assertions for colored names in table rows.

| Effort | Candidate source SHA-256 | Candidate package SHA-256 | Private measurements JSON SHA-256 |
| --- | --- | --- | --- |
| High | `ddfbf964ee9dec8679ab0668ccb8f85c82774c94393e1dd88b7ed4f64cf9532b` | `1890a4f7aa217eb9ea1fb1438f6844db3d37eafb98ec32576fe164c1dcbbac16` | `1033ba7ef5156736ab17cd38486a301f405e1c76ae402e994107925a2b17363a` |
| Medium | `a90b7aa3fe28b410a4619775f0f6468048bcc53745fdd2ab8139d6f96133f181` | `2ac6b7e0ff0a224a8f23bba9d2c9cc982bbb36183b9ae9b66e61792edae11a81` | `5e0e148fdcab22667b8548834f496dd3ccb27aa4e7e3948e6f3b5be580ac214e` |

Medium generated 2,972 fewer output tokens and saved 4.281 seconds of repair time. Its browser failures added 43.167 seconds of verification time. The provider cache was warm from the high run when medium started. It reported 954 cached input tokens on high's first call and 7,997 on medium's identical first prompt. This is one stochastic replay per effort with one repair each. It supports keeping the repair effort override opt-in. The full replay outputs and model-call measurements are private scratch artifacts.
