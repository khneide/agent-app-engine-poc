# Milestone 3 verification

## Deterministic verification

The run used macOS 27.2.1 on ARM64, Node.js 24.15.0, npm 11.12.1, Python 3.9.6, OpenSpec 1.17.0, and Google Chrome 158.0.8127.107. The locked dependencies included Mastra 1.87.0, Playwright 1.65.2, and MCP SDK 1.32.2. The engine and the workout reference used the same SHA-256-verified PocketBase 0.40.6 archive and HTMX 4.0.2 script from the local runtime asset cache.

From the repository root, with `APP_ENGINE_RUNTIME_ASSETS` set to the directory holding the pinned downloads, the run prepared the reference and used the documented deterministic entry point. Scripted builder outputs and mocked provider responses exercised the model boundary without calling a model service.

```sh
./examples/workout-tracker/reference/prepare
WORKOUT_BROWSER_CHANNEL=chrome node --test engine/*.test.mjs acceptance/workout-tracker/*.test.mjs
```

The latest suite passed 45 tests in 35.8 seconds, including all 15 prior lifecycle regressions. No tests failed or were skipped. [Generation commands](../../../README.md#generate-and-verify-a-package)

| Check | Observed result |
| --- | --- |
| Prepared build and deployment | The original lifecycle tests passed for spec retention, mutation checks, independent verification, startup diagnostics, shutdown, and record retention and isolation across app IDs. |
| Spec acceptance and provider outcomes | Strict validation rejected malformed input before builder or runner invocation. A later CLI inspection returned the accepted bytes after the original file changed. The planning tools retained a valid design and task list and rejected a malformed submission. Clarification and an HTTP 401 provider error each retained an inspectable outcome. The provider credential canary was absent from saved artifacts. |
| Model configuration | Mocked oMLX and OpenAI requests checked provider selection, reasoning effort, sampling where supported, and credential handling. Fresh inspection retained the public settings. The sandbox check confirmed that the independent runner did not inherit either model credential. |
| Builder and candidate boundaries | The initially empty source workspace exposed the declared inputs through scoped file tools, rejected reserved writes, and allowed deletion and unique text replacement in app-owned files. Candidate verification denied access to the reference, runner, record, and credential canaries and allowed writes only to its data directory. The launcher rejected data paths outside disposable storage. The sandbox served the complete pinned HTMX asset and still blocked a new connection even when it used the app's assigned source port. |
| Pinned assets | The candidate launched with the pinned runtime after source removal. The test checked the runtime version, asset digests, and skill revisions. |
| First-pass generation | A model tool submission reached verification on its last allowed model step. A completed tool stage at its limit also reached verification when scoped source existed. An empty workspace could not reach the runner. The scripted workout candidate passed all four checks on attempt one. A fresh CLI invocation inspected that build after workspace and asset staging removal. Deployment started empty, and redeployment preserved its one working set in browser history and MCP. |
| Model output limit | During implementation, a model response reached its token limit after writing source. The workflow retained the written bytes and reached the independent verifier. A token limit reached during planning or during implementation with empty source left an actionable diagnostic and reached no verification attempt. |
| Repair and fresh verification | A scripted workout candidate counted a warm-up and reported 3 working sets where the check expected 2. Its diagnostic reached the builder. The complete runner used fresh data and passed on attempt two. Both attempts remained inspectable, and only the second package digest resolved for deployment. A separate case confirmed that the next repair receives evidence when source and diagnostics repeat. |
| Browser and request failure diagnostics | A package served decimal bytes instead of HTML. The same independent browser scenario failed and retained the HTTP status and a bounded excerpt of the rendered page. A failed scenario also retained sanitized PocketBase request errors before removing its disposable data. |
| Graceful candidate shutdown | The isolated runner launcher preserved a pinned PocketBase request exception in the checkpointed database. The prepared launcher test verified that its supervised worker still received the group SIGTERM. |
| Repair limits and unavailable runner | With zero repairs, the builder planned and implemented once and the independent runner ran once. With one repair, the runner ran twice and both attempts failed. The final diagnostic was retained and the CLI rejected deployment in both cases. An unavailable runner produced an infrastructure diagnostic and triggered no repair. |

This deterministic run covered macOS ARM64 and Google Chrome. Generated candidate execution requires the macOS sandbox. The run did not exercise macOS x86-64 or Playwright's downloadable Chromium Headless Shell.

### Strict OpenSpec validation

Each documented command exited zero and reported its target valid.

```sh
openspec validate app-build --type spec --strict --no-interactive
openspec validate establish-reference-package --type change --strict --no-interactive
openspec validate prove-package-lifecycle --type change --strict --no-interactive
openspec validate generate-app-package --type change --strict --no-interactive
(cd examples/workout-tracker && openspec validate workout-tracking --type spec --strict --no-interactive)
```

## Live verification

The live run uses a clean copy of the repository sources at `edf94b664a0fed2f3cbd4b7444dd1d715fffd50d` with the Milestone 3 implementation overlaid. The copy excludes ignored files, prepared reference runtime assets, existing app data, and installed dependencies. Both npm lockfiles were installed in the copy, and nine focused model and submission tests passed.

The authenticated local oMLX 0.8.4 model catalog listed `Qwen3.8-27B-4bit` and `Qwen3.8-27B-DFlash2`. The run uses the standard `Qwen3.8-27B-4bit` checkpoint. It loads the ignored credential file from outside the clean copy.

| Declared input | Identity |
| --- | --- |
| Original workout spec SHA-256 | `ecc27a1e72e369aac9a40157114dee59dd23f03bdf75cdf1f9c426b90e0e525b` |
| Runner entry SHA-256 | `ed292ec7dd94352c3128d3a6bf7a3720654d6c5b9839592ef338484fb8cfa2e6` |
| Engine | Node.js 24.15.0, Mastra 1.87.0, OpenAI adapter 4.0.127 using the local oMLX endpoint |
| Candidate runtime | macOS 27.2.1 ARM64, PocketBase 0.40.6 and HTMX 4.0.2 from the checksum-verified runtime asset cache |
| Guidance | Generic package contract, PocketBase Best Practices 1.4.0 at `6565fa03a8356bfc3127b1e7d086787a19e71813`, HTMX Guidance and HTMX Debugging 4.0.2 at `b3ad39a947fe6ee48dd5e9958959e24964dac430` |

The initial live build used the default model limits and permitted two repairs. The model completed three tool-call responses during planning. The CLI exited 1 at the 300-second planning deadline with a provider diagnostic that points to request time limits. The build retained its declared inputs and reached zero verification attempts.

The second live build used low reasoning effort, a 600-second planning deadline, a 360-second step deadline, and four permitted repairs. The second planning response reached the 12,000-token output limit with oMLX reporting `finish_reason=length`. The CLI stopped during planning. This build reached zero verification attempts.

The next build added a 1,024-token oMLX thinking budget. The model completed ten planning tool calls, then returned a response with `finish_reason=stop`. The response failed the engine's design-and-task validation. The CLI exited during planning with zero verification attempts.

The engine added schema-validated tools for submitting a design and task list or asking a clarification question. The first build with those tools used those tools, a 1,024-token thinking budget, low reasoning effort, up to 16 planning model steps, a 600-second planning limit, a 360-second step limit, and up to six repairs. It completed planning and produced five source files. The implementation stage reached its 720-second deadline while the provider was still calling tools. The CLI exited 1 and retained the sources. No candidate reached verification.

The first build with explicit candidate submission added explicit candidate submission for implementation and repair. It used the standard checkpoint with a 900-second implementation limit and a temperature of 0.2. The model implemented an MCP route and browser source, then wrote `pb_hooks/000-engine-local.pb.js`, which the engine reserves. Package assembly rejects that collision and the live builder's tool set had no delete operation. We stopped the CLI before assembly and kept its generated source. It published no revision.

A fresh clean copy includes the source boundary's early reserved-path check and the model's scoped ability to delete its own source files. The next build tried the local `Qwen3.8-27B-DFlash2` alias to reduce inference time. oMLX returned HTTP 409 before planning completed. A separate short diagnostic confirmed that oMLX could not load that checkpoint because its parameters did not match the model architecture.

The following build returned to the standard checkpoint with the source correction tools. It kept low reasoning effort, a 1,024-token thinking budget, a temperature of 0.2, 16 planning steps, a 600-second planning limit, a 900-second implementation limit, a 360-second step limit, and up to six repairs.

Its first candidate reached the independent runner. PocketBase exited with code 1 before readiness because the generated migration's two select fields had blank values. The engine retained the launcher diagnostic and migration error. Qwen added a selection limit to the same nested field options and submitted a different candidate digest. The full runner on attempt two produced the same startup diagnostic. The next repair rewrote the migration while preserving the invalid nested options, so we interrupted that run and retained its two attempt records.

The pinned PocketBase skill's field-types example uses an older nested schema format. The generic package contract now documents field options as direct keys for the pinned PocketBase 0.40.6 runtime. A real generic select-field migration test verified those keys. The workout source and runner assertions were untouched.

A fresh live build used the verified runtime guidance and confined each stage's last model step to submission tools. It kept the previous tuning and time limits, with 10 planning, 20 implementation, and 12 repair model steps. Its generated migration used direct select field options. oMLX returned `finish_reason=tool_calls` on the final implementation response, but the engine received no valid candidate submission. The CLI exited 1 and retained the source. Verification did not run.

We assembled a frozen copy of those unchanged model-written files in a separate diagnostic check. The existing runner passed package startup and restart. The first browser scenario timed out waiting for the exact accessible label `Week starting`. The generated page used `Week starting (Monday)`, while the submitted spec describes the weekly selection without prescribing the accessible label. This diagnostic did not publish a revision or satisfy the live workflow exit check.

The next build started with an empty workspace and the verified runtime guidance. When implementation or repair reaches its configured tool-call limit with source on disk, the workflow can hand that source to the independent verifier. The run used the same model and time limits, eight planning, 16 implementation, and ten repair model steps, and up to six repairs.

Attempt one passed package startup and restart. The first browser scenario timed out waiting for `Week starting`. A separate isolated GET of the exact passing-startup snapshot returned HTTP 200 at `/` and `/index.html`. The body contained comma-separated decimal byte values because the route passed `$os.readFile()` bytes to the HTML response. The label was in the static source but absent from the rendered response. The engine sent the original browser diagnostic to the builder, which began a repair.

The first repair reached its model-step limit without changing source. Attempt two ran the complete independent runner against a fresh data directory and reported the same browser failure. We stopped this run and preserved both attempts. The generic contract now explains how the pinned runtime serves file contents as text and how to expose a declared MCP surface. The browser runner adds the HTTP status and sampled visible page text to failure diagnostics. Its scenarios and assertions are unchanged. The runner entry digest stayed the same. The diagnostic module `workouts.mjs` changed from SHA-256 `97be41d920377b599e1f0a73382def175fb45d69b743e727a90775ce0514bd4d` to `ad0d84738ec497bc2a3d164a79c5e9935976b4183db752a6e0a27984c1c8c04e`.

A fresh build used the updated generic contract and observed-page failure diagnostics. Its oMLX thinking budget was 768 tokens, and it used eight planning, 16 implementation, and eight repair model steps. It kept the same other tuning and time limits and permitted six repairs.

Its first candidate passed startup and restart. The browser timed out on `Week starting` and recorded a 200 root response with visible text `{"status":"ok"}`. This pointed the builder to a health response being served at the root. The issue is distinct from the earlier HTML byte decoding failure.

The first repair moved readiness to `/healthz` and the custom HTML route to `/{$}`. Attempt two passed startup and restart, then timed out on the same label. The runner's diagnostic now had no visible page text. An isolated GET of its retained package confirmed that the root returned HTTP 200 with a zero-byte HTML body. The new root route called `e.html(html)` without the status argument. This triggered another model repair.

Attempt three repeated the empty page and had the same source digest as attempt two. We stopped during the next repair, before it wrote any changes to the empty-page route. The engine added the full verified `e.html(200, toString($os.readFile(path)))` signature to the package contract and a scoped replacement tool that can update a single exact match in a generated source file.

A fresh build included the verified route signature and scoped editing. It used the same standard checkpoint, low reasoning effort, a 768-token thinking budget, temperature 0.35, eight planning steps, 16 implementation steps, and ten repair steps. The step timeout was 360 seconds. Planning and repair each had a 600-second limit and implementation had a 900-second limit. It permitted six repairs.

Its first candidate passed startup and restart. The browser reached the home route and received a PocketBase HTTP 400 response. A separate isolated launch of the same retained candidate reproduced it. The disposable runtime log showed `ReferenceError: weekFragment is not defined` because the generated handler called a top-level function that is unavailable in the handler's isolated JSVM scope. The full runner retained its HTTP 400 browser failure and the model began a repair.

The first repair reached its step limit with unchanged source. The second attempt passed startup and restart, then returned the same HTTP 400 browser result. The next repair began with the same candidate diagnostics.

The second repair moved rendering into a module that the generated handler loads inside its own scope. Attempt three passed startup and restart and rendered the workout form over HTTP 200. The browser then timed out on the exact `View week` button. The page rendered `Show week`; it also displayed a malformed week range. The runner's new page sample preserved those observations for the next repair.

The third repair changed the button name to `View week` with a scoped edit. Attempt four clicked it successfully. The browser then timed out waiting for the selected date `2026-11-30` to be visible and recorded the newly rendered malformed range. The next repair began with that date diagnostic.

The fourth repair added integer coercion to the candidate's date arithmetic. Attempt five retained the incorrect range and repeated the selected-date timeout with a different package digest.

The fifth repair corrected the week range. Attempt six reached the workout form with `2026-11-30 to 2026-12-06` visible, then timed out waiting for the exact accessible label `Weight`. The rendered label was `Weight (optional)`. The final permitted repair began with that diagnostic.

The sixth repair changed the label to `Weight`. Attempt seven entered the weight and then timed out selecting the exact `Weight unit` field, which the candidate called `Unit`. The CLI exited 1 after one initial build and six repairs. A fresh CLI inspection returned all seven attempt records and the original accepted spec bytes. The last package digest was `sha256:b189efdd0437c26e14cf3e9ae3bf7d16dcf52bd23e3b4940ddc305d61de9fa17`. No revision was published. The deployment command rejected the unpublished revision ID.

The full runner halted before reaching MCP on that candidate. Separately, an unchanged snapshot of attempt seven started in isolated disposable storage. The existing Streamable HTTP client got HTTP 400 during initialization and did not reach discovery or the weekly count. The runtime log recorded `TypeError: Not a function: [object Object]` for `POST /mcp`. This independent diagnostic published no revision.

A build with the original specification used the original accepted spec bytes and the same runner assertions. The runner's diagnostic path could attach bounded request errors from disposable PocketBase data, and the generic package contract documented handler scope. It allowed twelve repairs with the same model settings. We stopped it during implementation before any verification attempts to begin the separately approved clarified-spec trial.

### Clarified specification trial

The caller approved a new submission that makes the client-interface details explicit, including accessible control names and the MCP transport and result shape. Its SHA-256 is `539aacf26dabc23ca8f827d0eed415eb8a5a9dc53d54afd1684c95aecb29c74f`. The initial spec and its attempt evidence are retained under their original build IDs. The independent runner's assertions are unchanged.

A fresh build started with empty source in a distinct clean copy whose package contract also documents verified PocketBase request accessors. It uses Qwen3.8-27B-4bit with low reasoning effort, a 768-token thinking budget, temperature 0.35, eight planning steps, 16 implementation steps, and ten repair steps. The planning, implementation, and repair deadlines are 600, 900, and 600 seconds. The step deadline is 360 seconds and the build permits eight repairs.

Attempt one passed package startup and restart. The browser received HTTP 400 at the home route. An independent isolated check of the retained package found `ReferenceError: currentMonday is not defined` in disposable PocketBase logs. The model repaired the scope by loading the relevant helpers inside its route handlers.

Attempt two passed package startup and restart, opened the accessible workout form, and clicked `Log set`. The browser still observed an empty history. A separate Chrome check with the unchanged attempt-two package and independent submission helper found no POST and zero records in disposable storage. Both the on-disk asset and its response `Content-Length` were 37,477 bytes, but the isolated static route sent 512 bytes and closed the connection. Chrome recorded `net::ERR_CONTENT_LENGTH_MISMATCH`, so HTMX never initialized the form. A direct POST to the same package returned HTTP 200 with the expected exercise and weight in its HTML fragment and persisted one row in a separate disposable database. This diagnostic published no revision.

Attempt three had identical source to attempt two and repeated the empty history failure. The workflow retained both attempts. We stopped this run during the next repair after reproducing the underlying sandbox error. The original CLI exited 130 and preserved all three attempts.

The corrected macOS candidate profile permits static file transfers on accepted sockets with the assigned package port. The fixed profile delivered all 37,477 HTMX bytes and still denied outgoing connections to a separate loopback canary. With the exact attempt-two package and the corrected profile, the normal independent runner passed package startup and restart and browser persistence across restart. It then failed the mixed workout scenario because an omitted weight displayed `0 kg` instead of `—`. The diagnostic used a fresh disposable database and published no revision.

A fresh build started from empty source in a distinct clean copy with the corrected profile. It uses the same clarified spec, independent runner, standard local Qwen3.8 checkpoint, and inference settings. The implementation limit is 20 model steps and 1,100 seconds. The planning and repair limits remain eight and ten model steps respectively, both with 600-second deadlines. Each step has a 360-second deadline and the build permits eight repairs.

To reproduce these settings, configure the local oMLX credentials as documented in the README and run the following from a checkout with both npm lockfiles installed and Chrome available. The observed run used the checksum-verified offline cache through `APP_ENGINE_RUNTIME_ASSETS`.

```sh
state_dir="$(mktemp -d "${TMPDIR:-/tmp}/app-engine-generated.XXXXXX")"
APP_ENGINE_PROVIDER=omlx APP_ENGINE_MODEL=Qwen3.8-27B-4bit \
APP_ENGINE_MODEL_BASE_URL=http://127.0.0.1:8000/v1 \
APP_ENGINE_MODEL_REASONING_EFFORT=low APP_ENGINE_MODEL_TEMPERATURE=0.35 \
APP_ENGINE_MODEL_EXTRA_BODY='{"thinking_budget":768}' \
APP_ENGINE_PLAN_MAX_STEPS=8 APP_ENGINE_IMPLEMENT_MAX_STEPS=20 APP_ENGINE_REPAIR_MAX_STEPS=10 \
APP_ENGINE_PLAN_TIMEOUT_MS=600000 APP_ENGINE_IMPLEMENT_TIMEOUT_MS=1100000 \
APP_ENGINE_REPAIR_TIMEOUT_MS=600000 APP_ENGINE_MODEL_STEP_TIMEOUT_MS=360000 \
WORKOUT_BROWSER_CHANNEL=chrome \
node --env-file=.env.milestone3.local engine/cli.mjs generate --state-dir "$state_dir" \
  --spec examples/workout-tracker/openspec/specs/workout-tracking/spec.md \
  --runner acceptance/workout-tracker/check --max-repairs 8 \
  > "$state_dir/generation.json"
```

The fresh run completed planning and generated a migration, hook routes, shared helpers, and the HTMX page. Attempt one passed package startup and restart. The browser loaded the selected week but found a `No sets` placeholder rendered as a row in the history table, where it expected no records. The workflow retained the failure and started model repair against the same accepted inputs.

A separate MCP check on the frozen first attempt received a successful `initialize` response and HTTP 400 for `notifications/initialized`. The disposable PocketBase log reported `TypeError: Cannot assign to property status of a host object`. The independent client could not finish connecting, so this check did not reach discovery or a count response.

Attempts two through four retained the same source digest. The independent runner again passed startup and restart and reported the same placeholder row in each attempt. We stopped the older CLI during the next repair after verifying that the source was still identical. It exited 130 and retained all four attempts.

### Clarified empty-history and optional-weight requirements

The caller approved making the existing empty-history and optional-weight requirements explicit in the example. The revised spec has SHA-256 `64221498e2850d5ae8613a6b10c74247e747063c4917fadd7754f66f302aae4f`. It specifies zero history data rows for an empty week and distinguishes an omitted weight from an entered zero when a weight unit is selected. The runner and its assertions are unchanged.

A fresh build started from empty source in a distinct clean copy with the corrected static asset profile, guidance verified against PocketBase for empty HTTP 202 responses, and previous-attempt evidence when a model repair repeats the source or failure. It uses the settings above with `--max-repairs 10`.

The first candidate passed package startup and restart, then passed the browser check for a logged set persisting across restart. The next scenario found that an omitted weight displayed `0 kg` instead of `—`. A frozen-package diagnostic confirmed that an omitted weight and an entered zero both persisted as numeric `0` with unit `kg`. The workflow retained the browser result and started repair.

An independent check of the frozen first package completed MCP initialization and discovered `weeklyTotals`. It returned `structuredContent.workingSets` of `0` in empty storage and `1` after logging a working set and a warm-up. This diagnostic used separate disposable data. The build still needed to pass the complete acceptance runner to publish a revision.

The first model repair changed the weight input from a numeric to a text control. Attempt two still passed startup and browser restart and repeated the omitted-weight failure with a different source digest. The workflow passed that repeated diagnostic to the next repair.

The second repair explicitly assigned the nullable weight value to the record. Attempt three kept the same two passes, but PocketBase still produced `0 kg` for the omitted weight. Attempt four retained the same source and browser result. The engine retained each candidate and supplied the repeated diagnostics to the next repair.

Attempt five changed renderer comments while keeping the same behavior. It passed startup and browser restart again, then reported the same `0 kg` diagnostic for the omitted weight.

The next repair stored the optional weight as text. Attempt six showed the omitted weight as an em dash and advanced to the entered `0 kg` warm-up, which it also rendered as an em dash. A separate Chrome probe confirmed the browser submitted `weight=0` with `kg` selected. A generic pinned PocketBase check confirmed that the form parser exposes it as numeric zero. The generated handler's fallback for falsy values discarded it before storage. The live workflow continued repairing the new observed failure.

Attempt seven reverted the optional weight field to a number and adjusted display formatting. The runner again passed startup and browser restart, but the omitted entry regressed to `0 kg`.

Attempt eight stopped persisting the unit for an omitted weight. The runner still passed startup and browser restart. The omitted value rendered as `0`, so the same scenario still failed.

Attempt nine added a separate stored text field for the supplied weight. It restored the correct omitted-weight display and reached the entered-zero assertion. The generated route still discarded numeric zero when parsing the form, so the warm-up rendered an em dash.

Attempt ten removed the presence check from the renderer and the omitted weight again displayed as `0`. The launcher and browser restart checks continued to pass. The workflow proceeded to its final permitted repair.

Attempt eleven retained the same browser failure with a changed source digest. The CLI exited 1 without publishing a revision. The last package digest was `sha256:da414dd25339b8f71199072589c1982d5124f60f588c9f757bd9aca276b82304`. A fresh CLI inspection returned the same build record, all eleven attempts, and the exact approved spec bytes. A fresh CLI deployment rejected the unpublished revision ID.

### Trial with verified numeric handling guidance

The clarified-spec build started from empty source in a distinct clean checkout. It uses the same approved spec, unchanged independent runner, standard local model, and inference limits as the previous trial, including ten permitted repairs. Its generic package contract adds two verified PocketBase 0.40.6 behaviors. The form parser can expose `0` as a number and an optional numeric field stores zero for an omitted value. The contract recommends preserving zero during parsing and tracking presence separately when it matters.

The model generated a separate `hasWeight` flag and preserved numeric zero when parsing form inputs. Attempt one passed startup and browser persistence across restart. The mixed workout scenario accepted all three rows, including `—` for an omitted weight and `0 kg` for the entered zero. The runner then expected the bare integer `2` in the status element and observed `Working sets: 2`. The workflow started a repair using that new diagnostic.

A separate MCP diagnostic of the frozen first candidate received HTTP 400 during initialization. The retained disposable runtime log reported `ReferenceError: originAllowed is not defined`. The generated handler called a top-level function unavailable in its isolated PocketBase scope.

The first repair made the browser status text an integer. On attempt two, the independent runner advanced past the mixed rows and browser count to MCP initialization, where it observed HTTP 400. The workflow started a second repair.

The second repair relocated the Origin validation helper into a CommonJS module loaded within the generated route handler. The CLI exited zero on attempt three. The independent runner produced these results with empty stderr.

```text
PASS Package starts and restarts (launcher)
PASS A logged set persists across a restart
PASS Warm-ups stay visible and only working sets contribute to the count
PASS A week with no entries has a zero count
```

The engine published attempt three with package digest `sha256:b9a8a52608dbe2186298c0125db7d385cd133fcb7f459b36bd79931fc460cc56`. Its source digest is `sha256:ad865f7d4d9bd15e3b3f51861bc6d6d0cdc481ca44f039f665bd789e326362b4`. A fresh `inspect` invocation matched the generation result, including all three attempts. `inspect --spec` returned the exact accepted bytes with SHA-256 `64221498e2850d5ae8613a6b10c74247e747063c4917fadd7754f66f302aae4f`. Resolving the published package independently reproduced its recorded digest.

Fresh `deploy` invocations used the exact revision and the same app ID and data directory. The first deployment started with empty browser history and an MCP count of zero. Through Chrome, we logged one working set and two warm-ups, explicitly choosing `kg` for both a blank weight and an entered zero. Their weight cells displayed `—` and `0 kg`, respectively. After shutdown, redeployment kept all three records exactly once and MCP reported one working set. The generated source and independent check assertions remained unchanged during inspection and deployment.

A supplemental `GET /mcp` with `Accept: text/event-stream` returned HTTP 400 on deployment. An isolated reproduction using the exact published package recorded `TypeError: Object has no member 'set'` in disposable PocketBase logs. This GET-path defect remains in the revision. The independent MCP checks passed initialization, discovery, and weekly totals over POST before and after restart.

### MCP transport verification

The generic PocketBase guidance now identifies the request authority accessor and the response header method, both exercised against the pinned runtime. The example spec adds a scenario for the Streamable HTTP transport behavior. Its SHA-256 is `698ba689ad7be156f7892f05f35cdd4f3a19b1931d00d2435661f88c7c157e27`. The separate `check-with-transport` entry point runs the four original checks and then verifies the MCP GET and Origin responses. Its SHA-256 is `d179245eeba04988b1daa5207697754ed1d44294fbf5ef936aa6d33cf0d1a2d4`. [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

The PocketBase 0.40.6 reference passed all five checks in Chrome. The revision from the clarified-spec trial passed the original four checks under the candidate sandbox and failed the transport scenario. It returned HTTP 400 for GET without Origin, GET with the app's Origin, and GET and POST with an invalid Origin.

The first transport trial started with empty source in a separate clean checkout using the transport scenario and runner. It uses the standard `Qwen3.8-27B-4bit` checkpoint with the same inference limits as the previous trial and permits ten repairs.

The model wrote six files but reached its 12,000-token output limit on the last implementation response. oMLX recorded `finish_reason=length`. The CLI exited during implementation with no verification attempts and no published revision. A disposable snapshot of the generated source returned HTTP 405 for both valid GET probes and HTTP 403 for both invalid Origin probes. A separate full-run diagnostic passed startup and the browser-persistence scenario, then failed when logging a working set with blank weight. A direct form submission returned `validation_required` on the generated boolean presence field. The exact same handler accepted an entered `0 kg`.

The pinned PocketBase runtime rejects false on a required boolean field. A generic runtime test verified both that rejection and that an optional boolean persists false. The package contract now directs the model to use an optional boolean for presence flags. [PocketBase 0.40.6 boolean field](https://github.com/pocketbase/pocketbase/blob/v0.40.6/core/field_bool.go)

The transport retry started with empty source in a new clean checkout. The engine now passes written source to independent verification if an implementation or repair response reports the model output limit. The build uses the same spec, transport runner, model, and stage settings as the first transport trial, with `APP_ENGINE_MODEL_MAX_OUTPUT_TOKENS=8000`. To reproduce, use the shell command in the clarified specification trial with the new token setting, `--runner acceptance/workout-tracker/check-with-transport`, and `--max-repairs 10`.

The first attempt passed startup and restart. The browser received HTTP 400 at the home route. An isolated reproduction using the saved candidate recorded `ReferenceError: resolveMonday is not defined`. The first repair moved the helper into a CommonJS module and the second candidate's home route returned HTTP 200. The browser then timed out selecting the exact accessible `Set type` control.

The second repair explicitly associated labels with both selects. The browser submitted its first set on attempt three, but the save response replaced the history with an HTTP 400 error. A separate request to the saved candidate recorded `ReferenceError: resolveMonday is not defined` in the POST handler. Attempts four and five retained the same source digest and failed the same check.

The fifth model repair updated the POST handler to call the imported CommonJS helpers. Attempt six exited zero with empty stderr and passed all five independent checks.

```text
PASS Package starts and restarts (launcher)
PASS A logged set persists across a restart
PASS Warm-ups stay visible and only working sets contribute to the count
PASS A week with no entries has a zero count
PASS MCP handles GET and rejects invalid origins
```

The engine published the retry with package digest `sha256:ef75ab48e9704af24b2afc20d49490342aef2c85b464149d068492a3ef0a237e` and source digest `sha256:62c964551eca34b289431b76f8b88b17900f406d9c5c27e3390e3d83e2da531d`. A fresh CLI inspection matched the generation result and returned the exact accepted spec. Resolving the published package independently reproduced the digest.

The exact revision deployed with empty history and returned HTTP 405 for `GET /mcp`. The browser distinguished a blank weight with `kg` selected from an entered `0 kg`. Redeploying the same app kept all three records exactly once, and MCP reported one working set. The model wrote all generated source for this revision.

During retries, the runner had received a missing-history diagnostic even though a separate reproduction found the PocketBase exception. The engine-owned launcher was forwarding the same graceful signal that PocketBase also received from its process group. The corrected launcher receives one SIGTERM and forwards it, allowing PocketBase to checkpoint its log database. Rechecking the exact failed third package with the final launcher returned the missing-history diagnostic and the sanitized `ReferenceError` from `POST /sets`. Rechecking the exact published package with the final launcher passed all five checks.
