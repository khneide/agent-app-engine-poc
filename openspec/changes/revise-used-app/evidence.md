# Milestone 4 verification

## Deterministic verification

The clean-checkout run used macOS 27.2.1 on ARM64, Node.js 24.15.0, npm 11.12.1, and OpenSpec 1.17.0. It used the locked engine and browser dependencies, Chrome 158.0.8127.107, and checksum-verified PocketBase 0.40.6 and HTMX 4.0.2 from the local runtime asset cache.

From the repository root, set `APP_ENGINE_RUNTIME_ASSETS` to the directory containing the pinned downloads, then use the README entry points. [Generation and test prerequisites](../../../README.md#generate-and-verify-a-package)

```sh
./examples/workout-tracker/reference/prepare
PATH="/usr/bin:$PATH" WORKOUT_BROWSER_CHANNEL=chrome node --test engine/*.test.mjs acceptance/workout-tracker/*.test.mjs
```

The final run archived commit `13258d70d61b66f42d01db01837df4c9f5d28cf8` into a clean directory and passed all 69 tests in 49.1 seconds. The first full run had passed 67 tests with two SQLite diagnostic checks skipped because the selected binary was unavailable. With `/usr/bin` first on PATH, the operating system's SQLite 3.54.0 ran both checks. They verified sanitized PocketBase request diagnostics from disposable data, including shutdown through both update runner launchers.

| Check | Observed result |
| --- | --- |
| Verified lineage | Revision generation rejects invalid OpenSpec before reading the base or invoking a builder or runner. It copies only the passing attempt's checked source. Unavailable and prepared-only bases, missing source, and package or source digest mismatches produce inspectable setup diagnostics. |
| Revision planning | Mocked model tool calls read both accepted specs and files in the seeded workspace. Planning keeps its write boundary. Inspection retains the update's client-visible changes, migration intent, and lineage. |
| Independent upgrade verification | The runner starts two isolated launchers in sequence against the same disposable data. It records the verified base digest. The scripted defect passes the five original checks and also produces the new breakdown on newly logged records. It loses sight of base-created records. At zero repairs the build publishes no revision. With one repair the whole runner uses fresh disposable data and publishes only the passing snapshot. |
| Conditional deployment | The CLI applies a distinct tested revision to an app containing three base-created sets. Browser history and the overall total survive the change and restart. The breakdown reports one squat working set and one row working set through the UI and MCP. A competing stale request reports the current revision while the newer app serves the same URL and records. The separate app retains its own deadlift record and working-set count of one. |
| Migration and recovery | A versioned PocketBase migration changes a prior record from five repetitions to six. Restarting the new revision keeps six. A separate start fails after applying the migration and restores the old revision and its record of five. An interrupted deployment keeps its app guarded. After the test confirms both processes stopped and removes the stale guard, redeployment restores the original record. |

A separate invocation of `check-update` in the first clean copy used a prepared base and a scripted candidate. It exited zero with these eight lines.

```text
PASS Package starts and restarts (launcher)
PASS A logged set persists across a restart
PASS Warm-ups stay visible and only working sets contribute to the count
PASS A week with no entries has a zero count
PASS MCP handles GET and rejects invalid origins
PASS Review records logged before the summary was added
PASS A later working set contributes to the same exercise
PASS A week has no working sets
```

All seven README strict validations exited zero for the engine spec, four change proposals, and both workout submissions. [Strict validation commands](../../../README.md#validate-the-specifications)

## Live model update

The starting package is the revision from the Milestone 3 transport retry. Its sixth attempt passed all five independent checks. Its builder used `Qwen3.8-27B-4bit` through oMLX. Resolving the copy retained for this run reproduced the published package digest and the digest of the passing source.

| Input | Verified identity |
| --- | --- |
| Base package | `sha256:ef75ab48e9704af24b2afc20d49490342aef2c85b464149d068492a3ef0a237e` |
| Base source | `sha256:62c964551eca34b289431b76f8b88b17900f406d9c5c27e3390e3d83e2da531d` |
| Base specification SHA-256 | `698ba689ad7be156f7892f05f35cdd4f3a19b1931d00d2435661f88c7c157e27` |
| Revised specification SHA-256 | `5fec63d537d4e7cebcf960ea3ec80273cfec62ce5dba83ac8cf3dd35443b2e2c` |
| Independent `check-update` entry point SHA-256 | `d556d8020a3895fb0ee9335724f86222c45e36b6b85dce88b81f30312bd9b107` |

The update trial archived source commit `13258d70d61b66f42d01db01837df4c9f5d28cf8` into a clean directory and used a separate build state with the retained base artifacts. It deployed the base to a fresh app and logged the three sets through the browser. Browser history showed all three rows, and the browser and MCP each reported two working sets. The controller stopped the base before the update build started.

The update build used `Qwen3.8-27B-4bit` through local oMLX, with low reasoning effort, temperature 0.25, an 8,000-token output limit, and a 768-token thinking budget. The plan, implementation, and repair allowed 12, 20, and 10 model steps with deadlines of 600, 1,100, and 600 seconds respectively. Each model step had a 360-second deadline. The command allowed six repairs. [Revision command and input setup](../../../README.md#build-from-an-existing-revision)

The builder planned to add the table `Working sets by exercise` and the MCP field `workingSetsByExercise`. Its migration decision was to compute the breakdown from the existing `exercise` and `setType` fields, which supply the data for earlier sets. The child retains the original migration file byte-for-byte and adds zero migrations.

The first model-written candidate passed all eight independent checks in about 134 seconds from submission to verified publication. The runner and CLI exited zero with empty stderr. The engine published the passing revision.

| Published update artifact | Verified identity |
| --- | --- |
| Package | `sha256:5aa93587d94dd242dd62aa6c7a205141b04fd5cdf656b6bd4154052e51e908db` |
| Source | `sha256:ebe2c06b877e9f05d767cce1e61f088ba331902804f0f0a357e7dea52bafe3ca` |

A fresh `inspect` returned the same build record and the exact revised spec bytes. Independent checks recomputed the package and source digests for both revisions and matched the saved attempt result to the published build.

Conditional deployment updated the same app ID and reused its data directory. Chrome showed the three original rows exactly once, including the `60 kg` squat working set, the blank-weight row, and the `0 kg` squat warm-up. The UI and MCP reported two working sets and the breakdown `{"squat":1,"row":1}`. A stale conditional request exited 1 and printed a conflict with the base as `expectedBase` and the updated revision as `currentRevision`. The app kept serving the same results at the same URL. An ordinary redeployment of the updated revision reported the same history and counts. A read-only comparison of the stopped PocketBase database before and after rollout confirmed that the three record IDs and their stored field values matched.

The build state retains the base build, the new attempt's source, package and verification output in the update build directory, and a rollout log alongside the CLI results in the private trial archive. The verification environment was macOS ARM64 and Chrome.
