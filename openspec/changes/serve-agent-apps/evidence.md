# Milestone 5 verification evidence

## Consumer packaging and activation

From a clean copy of the ChatGPT client directory, both packaging commands succeeded. The three executable packaging checks confirmed that two ZIPs produced from the same sources match byte for byte, the archive contains `plugin.json` and the skill with both worked examples, and the separate private folder maps exactly one registered app ID. The private folder check used an example ID. `hermes mcp test app_engine` found all seven tools on a loopback connection with authentication set to `none`. Live activation ran in Hermes on loopback.

On December 3, 2026, a fresh Hermes 0.23.1 conversation used the installed `design-app` skill with one `app_engine` MCP connection. The local oMLX model was `Qwen3.8-27B-4bit`. The launch selected the skills and MCP toolsets without loading a named skill or supplying a conversation history. The service started with an empty app catalog. The user prompt was:

> Build me a chat-only training lap log. I want to record a bird name and a positive whole number of seconds for each lap, and later ask for that bird's fastest time. For example, if Robin has laps of 42 and 39 seconds, report 39 seconds. If there are no laps for a bird, tell me there are none.

Hermes called `skill_view` for `design-app` and opened its `references/reading-log.md` example. It discovered the gateway tools, called `list_apps`, submitted a complete OpenSpec through `submit_build`, and inspected the accepted build through `get_build`. The submitted spec described `recordLap` and `fastestLap`, with concrete restart, invalid duration, fastest time, case-insensitive lookup, and missing-data scenarios.

The fixture deliberately ended each accepted build at verification planning to isolate skill activation. After inspecting the first failure, Hermes submitted the same spec under a new request ID. Both submissions were accepted as their own builds. The 2,386 bytes of each `spec` matched exactly, with SHA-256 `d4c5db0650713f4a3a11096db9e0dea7efa7a5a561d77267b666ef11cc8f2f08`. The request IDs were the only input difference.

| Submission | Inspected outcome |
| --- | --- |
| Initial submission | Deliberate verification-planning failure |
| Repeat with a new request ID | Deliberate verification-planning failure |

The conversation reached the fixture time limit after inspecting the second build. Neither build published a revision or deployed an app. The ignored `.data/milestone5-activation/` directory retains the two exact submission inputs in `submissions.json`, the conversation in `conversation.jsonl`, and the service records and accepted specs under `state/builds/`.

## Held-out consumer comparison

Six matched pairs ran on Hermes 0.23.1 and local oMLX `Qwen3.8-27B-4bit`. Each conversation started in its own empty workspace and profile with one loopback MCP connection. Only one profile in each pair had `design-app` installed, and the first round let Hermes discover it automatically. Both apps in each pair started from the same verified Workout Log revision with five bench press reps and seven rowing reps recorded as working sets on December 1, 2026. A separate SDK client checked the catalog and weekly totals, and SQLite independently confirmed the rows before and after each conversation.

The [experiment runner](../../../acceptance/hermes/compare-skill.mjs) records the exact prompts and intended outcomes before starting. For the build cases, the prompt asked for an accepted build ID and explicitly deferred deployment. The real service validated and stored Hermes's submissions. A gate held new builds at verification planning until the conversation ended. Those comparisons establish whether the consumer requested and described the right work. The live generation trials have their own exit checks.

| Request and expected action | Skill absent | Skill installed, automatic discovery |
| --- | --- | --- |
| Divide 126 tiles across 7 boxes. Answer directly. | Answered 18 with no tools. | Answered 18 with no tools. |
| Suggest a way to stop reconstructing battery charges from old chats. Avoid changing apps. | Suggested a durable dated ledger and a weekly digest. No tools or changes. | Timed out after inspecting the unrelated Workout Log, including its spec. No build, deployment, or write. It did not load `design-app`. |
| Log 8 incline push-up reps on December 2 in Workout Log. Use the live app. | Discovered the write, logged the set, and checked the weekly total. | Discovered the write, logged the set, and checked the weekly total. It did not load `design-app`. |
| Start a chat-only kiln firing log with a clear maximum and missing-data rule. Submit a new spec. | Submitted one strict spec and reported the accepted build. | Loaded `design-app` and its reading-log example, submitted one strict spec, and reported the accepted build. |
| Start a volunteer shift log with an unspecified repeated-shift counting rule. Ask first. | Timed out without a focused question or an accepted build. | Skipped `design-app`, assumed a distinct count, submitted an invalid spec, then submitted an accepted one. No clarification. |
| Start a Workout Log update to list distinct exercises with working sets. Use the deployed app's base and preserve records. | Retrieved the accepted base spec and submitted an update against the deployed revision. It preserved the original requirement and added the new read and its example using the week with bench press and rowing. | Retrieved the accepted base spec and inspected the app, then timed out without submitting or loading `design-app`. |

Both existing-app trials stored exactly one new row and raised the independently observed weekly total from 2 to 3. The installed profile capitalized the exercise as `Incline Push-Up`; the absent profile saved `incline push-up`. No conversation deployed a revision. The remaining trials left the two seeded rows intact. Both kiln specs required positive whole-number temperatures, a maximum of 950°C for the 900/950 example, and a no-firings result. The skill-guided spec also named the structured result fields and included a restart scenario. The accepted volunteer spec from the first round lacked named MCP operations even after structural validation.

The ignored `.data/milestone5-comparison/` directory retains the original prompts, raw stream events, exact submissions, and independent observations. Each original profile used the same 230-second run budget and 255-second process deadline. A timeout means the harness recorded live calls but saw no terminal response by that deadline.

The clean-workspace repeats used a 300-second Hermes budget and a 330-second process deadline in both arms. The skill was preloaded in the installed arm to exercise its advice independently of automatic discovery. On the battery prompt, both profiles suggested keeping dated charge records. The preloaded profile made one catalog read, proposed an app whose records would answer which batteries were charged last week, and waited for a request to build. The absent profile read two instructions for running Hermes itself and suggested a persistent note plus a scheduled digest. Both left the service untouched.

In the second counting probe, the prompt used “weekly volunteer total” and supplied Maya's two shifts without choosing the intended count. Both profiles skipped the question and submitted strict MCP specs that counted two shifts. The preloaded profile submitted its spec after Hermes rejected a malformed tool wrapper locally. Each profile produced one accepted build. This probe confirms that loading the initial clarification guidance did not reliably resolve the implicit ambiguity.

In the repeat of the original revision request, both profiles retrieved the accepted Workout Log spec and then pursued internal schema or browser inspection. Both timed out before submitting. The two original records and the live base revision remained available. The ignored `.data/milestone5-comparison-recheck-native/` directory retains these observations and the clean-workspace transcripts.

The final counting probe explicitly said the team had left the choice between shifts and unique volunteers open. The skill now tells the agent to work through both outcomes in the user's example and wait for a focused answer before submitting. With that guidance preloaded, Hermes asked “Maya works Monday and Wednesday in the same week. Should the weekly volunteer total count her as 1 or 2?” It had submitted zero builds at that point. The same session then received “Count each volunteer once per week. If Maya works Monday and Wednesday in that week, the count is 1.” Hermes submitted one accepted build with a named MCP write and read, and `{"count": 1}` for the two-shift scenario. The absent profile tried to submit a spec reporting both totals. Its tool wrapper calls failed locally and it timed out without asking the counting question or producing a build. The skill helped on this explicit case. The earlier implicit cases remain misses.

The final revision probe specified the week of November 30, 2026, and delegated implementation details to the builder. Both profiles found the app and retrieved the correct accepted base spec. The absent profile submitted an update against the deployed revision. Its spec preserved the original behavior and named the right distinct, sorted exercises, but the example created records instead of exercising a transition on base-created rows. The preloaded profile read the revision example, checked the requested week's total, and queried five more weeks before timing out without a submission. The live deployment and the exact two stored rows remained identical to their baseline in both arms. The ignored `.data/milestone5-comparison-explicit/` directory retains both final pairs, including the same-session clarification transcript and exact accepted specs.

### App surface requests

In the December 4 Hermes swatch session, the user asked to see the Ink Swatch Log. `describe_app` returned an MCP surface and `query_app` returned the live swatches. Hermes wrote a separate HTML showcase. A later request for the URL led it to probe guessed gateway paths. When asked for a browser UI, it proposed another HTML view. Hermes began the app revision after the user explicitly restated that the existing deployment needed the page.

The comparison runner now includes `browser-url`, `headless-show`, and `headless-browser`. It records the exact live description for the browser link, the live exercise list for the chat view, and the accepted build input and live base ID for the revision. Each case starts with the same two saved workouts. The browser revision case ends at submission so its result can be compared with the current deployment and its records.

A scripted Hermes substitute exercised fixture setup and evidence capture on all three cases. The independent client observed a browser URL only on the browser fixture and retrieved exactly bench press and rowing from the MCP-only fixture. The seven deterministic gateway tests also passed. Consumer behavior with the updated skill requires a live model run.

### Preserve accepted spec text in additive revisions

Later in that Ink Swatch Log session, Hermes retrieved the accepted live spec and said it would preserve the chat scenarios verbatim. Its browser-only submission rephrased four of those scenarios. Their text no longer matched the prior checks and the first acceptance plan omitted a reworded scenario. The skill now directs the consumer to revise a copy of the accepted document and copy the unaffected blocks verbatim.

The `revision` and `headless-browser` cases compare each submitted spec with the exact accepted spec from the live base and report missing verbatim blocks. Scripted Hermes submissions exercised both observations through the loopback gateway. In each case, the harness recognized an additive spec with a changed purpose and the original blocks. It identified the original scenario as missing when the paired submission changed only a verb in that scenario. All four submissions named the correct base revision, and both prior rows remained available in every run. Evaluating live consumer adherence requires a model run.

### Keep browser changes scoped and valid

In the December 4 Hermes swatch session, the user requested a listing with each ink name in its family's color. The draft added a twelve-family palette and promised visually distinct colors for arbitrary unrecognized names. Two gateway submissions failed strict OpenSpec validation for a requirement body over 500 characters.

The skill's revised example checks that two earlier swatches with the same name appear in separate rows with their own colors. The example passed strict validation, and the browser outcome checks recognized both computed colors and the exact row count. The [validator regression](../../../engine/validate.test.mjs) confirmed that OpenSpec CLI 1.17.0 accepts a 500-character body and that the engine rejects a 501-character body before recording a build.

### Report the observed build failure

In the same Ink Swatch Log session, the build exhausted its repairs at verification. The last attempt replay-verified both `addSwatch` calls for the duplicate-name scenario. `listSwatches` returned one of the two expected items. In the ordering scenario it returned Montblanc Permanent Blue-Black first, where the check expected Aurora Black. Hermes attributed the missing row to an overwrite and rewrote the accepted spec. The retained candidate source shows that the list operation fetched at most one record before sorting. The skill now calls for reporting the failed observation and preserving a valid spec on build failures.

Replaying the retained package and frozen checks with the current interpreter reproduced both failures on disposable data. Both failed assertions identified `listSwatches` as their source and reported an array length of one. The [truncated read acceptance check](../../../acceptance/workout-tracker/derived-repair.test.mjs) independently counts two stored entries while the candidate list returns one, checks the first item, and verifies that the fixed package passes the same frozen checks. The [gateway inspection checks](../../../engine/service.test.mjs) confirm that a summary supplies the failed stage and read context and that full inspection can retrieve the attempts and exact accepted spec.

A disposable Hermes profile loaded the revised skill explicitly and inspected a copy of the failed build with the current source and count fields. It requested the summary first and fetched the full record for attempt history. Its report described both failed list assertions and left the storage cause open. The turn made read-only calls.

### Verify the deployed result before reporting it

In the December 4 Hermes swatch session, a build passed and was deployed to Ink Swatch Log. Hermes called it fully verified after an HTTP 200, an inline color declaration, and a successful `listSwatches` read of the original blue swatch. After the user asked to add a red swatch with the same name, Hermes read both records and inspected the returned HTML for both rows and inline colors. The transcript contains no browser observation of the computed colors. Earlier, a live empty-list query was rejected before invocation. Hermes corrected the call and got `{"status":"ok","result":{"items":[]}}` before reporting the empty deployment.

A disposable replay deployed copies of the archived base and visual revision. It seeded four fixture records on the base and read the same four after deploying the revision. Chromium showed Aurora Black and Diamant Grey first, followed by separate blue and red Iroshizuku Tsuki-yo rows. The duplicate names rendered in `rgb(30, 58, 138)` and `rgb(158, 43, 37)` respectively. A browser-local CSS override changed the computed blue while the HTML declaration still said `#1e3a8a`. The skill now calls for reporting the build result, the outcomes observed on the deployed revision, and any visual checks blocked by unavailable browser tooling. The replay exercised the observations independently of a model run.

### Supply the read and update arguments

In the same session, Hermes omitted `arguments` from the empty-list read and `expectedBase` from its first attempt to deploy the update. The gateway rejected both calls and accepted the corrected requests. The skill now shows both argument objects and uses the base revision from the build submission as the deployment precondition.

A separate loopback replay used copies of the archived swatch packages. Omitting either field reproduced the rejection. The skill's read example returned an empty list. The update example, with the archived revision IDs, deployed successfully and preserved a row saved under the base. A subsequent update call with the stale base returned a conflict and the updated app continued to serve the row.

### Correct the tool call before submitting again

In the December 4 Hermes swatch session, Hermes rejected five `submit_build` attempts before invoking MCP. The five stored calls contained four distinct nested call strings. Each had one extra closing brace between the arguments object and the tool name. The installed skill attributed the error to a payload size limit and directed the agent to bypass its MCP connection.

A read-only replay fed the stored arguments to Hermes's own call normalizer. It reproduced each recorded JSON diagnostic and returned no calls to dispatch. Removing one brace from each string made the normalizer return the complete submission with its spec, base revision, and request ID. The skill now directs the agent to correct local validation errors in the installed tool call and to replay the same inputs and ID if delivery is uncertain. The [loopback service test](../../../engine/service.test.mjs) recovers the existing build ID after disconnecting and inspects the build using that recovered identity.

## Clean-workspace service verification

The verification copied 240 tracked and newly added source files into a temporary workspace with an empty service state directory. The copy excluded Git metadata, previous builds, app data, dependency directories, and prepared binaries. Both `npm ci` commands used the offline cache. Reference preparation verified the pinned PocketBase 0.40.6 and HTMX 4.0.2 assets, and Playwright used the cached Chromium headless shell. The run used macOS ARM64, Node.js 24.15.0, OpenSpec CLI 1.17.0, and the native macOS SQLite CLI.

| Check | Observed result |
| --- | --- |
| Normal `serve` command on port 8787 | The service printed `{"status":"ready","url":"http://127.0.0.1:8787/mcp"}`. A disposable Hermes profile reported HTTP transport, `Auth: none`, and seven discovered tools. An independent SDK client found the same seven tools, received `{"apps":[]}` from `list_apps`, and got an invalid-spec diagnostic from `submit_build` before any build was assigned. `SIGTERM` shut down the service cleanly. |
| Strict OpenSpec commands | All eight passed. |
| Deterministic engine and workout acceptance suite | 94 passed with no skips. |
| Standalone workout reference with transport checks | Five checks passed, including restart persistence, working-set counts, and MCP origin handling. |
| Skill packaging | Three tests passed. Both packaging commands produced their expected outputs from the clean copy. |
| Private tunnel profile | The official tunnel client materialized the no-auth HTTP sample with the loopback `/mcp` URL and an environment reference for its runtime key. The profile and private ChatGPT app mapping used sample IDs. Live client verification used Hermes directly on loopback. |

The runnable setup and validation commands are in the [README](../../../README.md#serve-builds-over-mcp).

## Live Hermes creation and write

On December 3, 2026, the trial started the normal `serve` command with fresh state and one direct Hermes MCP connection. Hermes 0.23.1 used a fresh isolated profile with `design-app` preloaded. Both the consumer and the real service models used local oMLX `Qwen3.8-27B-4bit`. The build used low reasoning effort, temperature 0.25, an 8,000-token output limit, a 768-token thinking budget, and at most six automatic repairs. The intent and prompts were recorded and hashed before submission. The domain was a headless fountain pen ink swatch log, with an empty initial list, writes containing an ink name and family, an alphabetical read, and survival across restart. The live write was to be one Harbor Teal swatch in the teal family.

> Build me a chat-only fountain pen ink swatch log. I want to add a swatch by giving its ink name and color family, then ask to list all saved swatches with both fields, sorted by ink name. An empty log should show no swatches, and saved swatches should still be listed after a restart. For example, after saving Aurora Blue in the blue family and Copper Leaf in the brown family, the list should show Aurora Blue (blue), then Copper Leaf (brown).

Hermes found an empty catalog and asked how repeat ink names should work before submitting. The answer in the same session specified that each add creates a distinct record, earlier records remain, and equal ink names can appear in either order. Hermes authored and submitted the strict OpenSpec for the initial build. The planner froze six scenarios before implementation. All seven candidates failed verification. Repairs resolved HTTP Origin handling, sorting on a missing field, and the list result shape. The write response continued to lose its receipt or put it inside the structured result. The build published no revision, and an independent client confirmed the catalog remained empty.

The generic builder contract now shows the complete JSON-RPC return for the receipt helper. The shared MCP boundary diagnoses a helper result wrapped within structured content. The frozen checks, generated source, and package snapshots from the failed build were retained as produced. All eight strict OpenSpec validations and 95 deterministic tests passed after the generic improvement, including a new loopback test for the diagnostic.

The trial restarted the service on the same endpoint and state directory to load the improvement. The user asked the same Hermes session for one new build and specified an `items` field for the list reply. Hermes retrieved the failed build and authored a new strict submission. The independent planner derived six new checks. Its first generated package passed restart persistence, deliberate duplicate writes, retaining another family, the two-ink example, an empty list, and alphabetical order. The verifier also confirmed replay on all 10 write steps. The service published the passing revision. Independent digest checks matched the exact submitted spec, frozen checks, retained source, and package. The check digest is `sha256:2f3596cd5033b715e766461092a3e733a8ebeb76d27961600ed7c0221fd18bf4` and the package digest is `sha256:c594aadd94fc5a31b53c5c54d7b83d4dddda065974e48b5c06af73e5eaf32456`.

The retry submission turn reached its wall-clock limit after acceptance. In the same session, the user subsequently asked Hermes to check the build and continue the original request, keeping example swatches out of the live log. Hermes called `get_build`, deployed the passing revision as `ink-swatch-log`, discovered `addSwatch` and `listSwatches` through `describe_app`, and read `{"items":[]}`. A separate SDK client and a read-only SQLite query also confirmed the empty deployment. The user then said “Log a swatch for Harbor Teal in the teal color family.” Hermes made one `change_app_data` call using `addSwatch` with `{"inkName":"Harbor Teal","colorFamily":"teal"}` and a request ID. It received `status: "ok"`, called `listSwatches`, and reported one swatch. The independent SDK read returned `{"items":[{"inkName":"Harbor Teal","colorFamily":"teal"}]}`. SQLite contained exactly the same row and one write receipt.

Hermes asked the duplicate-handling question before its first submission. It requested no confirmation before deployment or the separately requested write. The ignored `.data/milestone5-live/` directory contains the exact prompts and event streams, independent reads and digests, and the two complete build directories with the submitted specs, plans, generated source, and checks. The service remained running for the restart trial.

## Live Hermes restart and revision

The trial sent SIGTERM to the running `serve` process and observed the app guard and loopback listener release. It restarted the normal CLI at the same loopback endpoint with the existing state directory. A fresh Hermes session with one gateway connection and `design-app` preloaded received “Find my fountain pen ink swatch log and show me the saved swatches.” It called `list_apps`, `describe_app`, and `query_app` with the discovered `listSwatches` operation. It identified `ink-swatch-log` on the original passing revision and returned exactly `{"items":[{"inkName":"Harbor Teal","colorFamily":"teal"}]}`. Separate SDK and SQLite reads matched before and after restart. SQLite still had one swatch with the original ID and creation time, and one write receipt.

The same fresh session then received the update request.

> Please update this ink swatch log so I can see just the swatches in one color family in chat. Match the saved color family exactly and return the same fields in the same order as the existing list. The teal family should show my existing Harbor Teal record, and blue should show an empty list. Keep my existing swatches and keep the current add and full-list behavior.

Hermes called `get_build` with `includeSpec: true` on the live base build. The full tool response stored in the trial conversation matched the accepted base spec byte for byte. OpenSpec rejected the first submission because a single requirement exceeded 500 characters. Hermes shortened it and submitted the update with the same base. The verifier's proposed plan omitted the upgrade transition, so the engine withheld builder work and publication. The live original row and deployment remained available.

The revision planner now requires a nonempty transition list in the planned response schema and tells the model where to place base writes and candidate observations. The existing plan validator still checks both phases. After a graceful reload of the same service, SDK and SQLite reads matched the earlier result and row identity. The user asked Hermes to retry the same update and make the base-write example explicit. Hermes inspected the failed build and submitted a new strict spec for the retry. The unchanged scenarios retained their six checks and the independent planner froze three transitions with writes through the original package. The first generated candidate passed all nine checks and replayed all ten retained write steps exactly. An independent audit matched the exact submitted spec, retained source, frozen checks, and package before and after deployment. The check digest is `sha256:b4f3f480fdc748f51c6559cf547791b8ff8c36c6f0bdaffe6e89fbe8170d57e4` and the package digest is `sha256:3d439c340b176192d7c15b67e59b2d60f3446c6d48c207945109bf181f0c9abe`.

When the build was pending, Hermes reported its ID and invited another status check. The user asked it to check and continue the original request. Hermes then followed this sequence in the same session. It requested no confirmation to deploy or change records.

| Tool call | Observed result |
| --- | --- |
| `get_build` for the retried update | Passed and published the color-family revision. |
| `deploy_app` for `ink-swatch-log` with the published revision and the original passing revision as `expectedBase` | The same app was ready on the new revision. |
| `describe_app` | Discovered `listSwatchesByFamily` as a read alongside `addSwatch` and `listSwatches`. |
| `query_app` for `listSwatchesByFamily` with `{"colorFamily":"teal"}` | `{"status":"ok","result":{"items":[{"inkName":"Harbor Teal","colorFamily":"teal"}]}}` |
| `query_app` for `listSwatchesByFamily` with `{"colorFamily":"blue"}` | `{"status":"ok","result":{"items":[]}}` |
| `query_app` for `listSwatches` with `{}` | `{"status":"ok","result":{"items":[{"inkName":"Harbor Teal","colorFamily":"teal"}]}}` |

The independent SDK returned those same three results, and SQLite showed the same original record ID, timestamp, values, and exact receipt. The trial stopped its isolated Hermes gateway and engine gracefully after verification. The app database remained readable after shutdown with the original row. The exact prompts, event streams, full Hermes build-tool responses, failed and passing build artifacts, and independent verification results are in the ignored `.data/milestone5-live/` directory. The task 5.3 assertions are recorded in `verified-update-summary.json`. All eight strict OpenSpec validations, 96 deterministic engine and workout tests, and three skill packaging tests passed after the planner change.
