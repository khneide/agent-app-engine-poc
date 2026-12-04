# Generate a package locally

## Entry point and inputs

The proposed local command takes a spec, an independent acceptance runner, and a repair limit.

```sh
node engine/cli.mjs generate --state-dir "$state_dir" --spec "$spec" --runner "$runner" --max-repairs 2
```

The caller supplies a behavior document and a trusted acceptance runner. A local configuration selects the live provider and model. The existing `build --package` command continues to accept a prepared fixture. Both entry points should call the same validation and package verification code. A passing generated build returns the same identifiers that `inspect` and `deploy` already accept.

Start with one Mastra workflow and one builder agent, as proposed in the decision log. The workflow owns the order of operations and the repair counter. The builder supplies the design, task list, and source edits. Use a scripted builder at that boundary in repeatable tests. Pin Mastra and the provider integration during implementation and verify their APIs against the installed documentation. [Mastra workflow documentation](https://mastra.ai/docs/workflows/overview)

## What the builder receives

- The accepted spec, pinned PocketBase and HTMX guidance, and the generic package contract. The contract includes the pinned runtime versions, the foreground launcher arguments, loopback readiness at `/healthz`, and use of the supplied data directory.
- A fresh directory for generated source. The engine assembles the generated source with checksum-verified runtime assets. Factor reusable preparation out of the existing reference preparation code where useful. Record which launcher or runtime files the engine supplied.
- On repair, its prior source and the failed scenario, expected and observed result, and relevant startup or application logs. For a material ambiguity in the requested behavior, return the builder's question with the build ID. The caller can answer by submitting a clarified spec as a new build.

For the live workout run, use the submitted workout spec as the only app-specific planning input. The independent runner also checks accessible control names and the MCP route. Record any mismatch and the feedback given to the builder. This lets the experiment distinguish what the spec conveyed from what the builder learned through verification.

Keep the original spec, reference tree, runner, build records, and live app data outside the builder's writable area. Restrict every file or command tool to its declared inputs and workspace. Run generated code during verification with disposable data and access only to its runtime inputs. Keep the reference and model credentials inaccessible to candidate processes and keep the runner and build evidence protected from their writes. A working directory alone does not enforce these boundaries. [Mastra sandbox documentation](https://mastra.ai/docs/sandbox/overview)

## Verification and repair

Accept the submission once using `recordSubmission`. Extract the operation that snapshots, hashes, and runs one candidate from `buildPackage` so each attempt can reuse it under the same build ID. The workflow records each attempt before choosing whether to repair or publish. A repair edits the working source while the preceding attempt's snapshot and result remain available for inspection. Each new attempt runs the full independent runner with fresh data.

The Mastra builder projects the recorded attempt into bounded prompt evidence. It groups equivalent observations in the same execution phase and retains the first failure, scenario IDs, and applicable setup and receipt evidence for each sampled group. It includes the failed check and distinct failure counts. For a script runner, it includes the exit result and excerpts from both ends of its output. Injected builders still receive the complete verification result from the workflow. Full inspection can retrieve that stored evidence.

Propose two repairs by default. The initial candidate and two repairs allow at most three verification attempts. A limit of zero still checks the initial candidate. Bound the agent's model/tool steps per planning, coding, and repair call as well. A model failure or unavailable runner produces a diagnostic for the caller. Only a candidate failure that the builder can address consumes a repair. A passing check and matching package digest publish that exact snapshot atomically through the existing revision mechanism.

If a coding or repair call reports its model output limit or reaches its step limit on a tool response, the independent runner evaluates the source already written by the builder. A model timeout, provider failure, or output limit in planning or an empty source workspace ends the stage with a diagnostic.

## Build record and exit evidence

Extend `inspect` with the accepted inputs, provider and model identity, Mastra and skill versions, runner version or digest, design and tasks, and the generated source and diagnostics for each attempted candidate. Local artifact paths under the build are sufficient. Record the package digest and revision for the passing attempt. An initial build has no base revision. Credentials stay in the model caller's environment.

The engine attaches a build-local collector to each Mastra stage invocation. The non-streaming provider adapter measures individual calls, including retried calls and calls aborted by a model deadline. It records safe fields from the provider's response metadata and elapsed time. The workflow persists them with its build record and full inspection exposes them. This boundary gives the engine build and candidate attempt attribution and keeps prompt, response content, and raw provider errors out of the measurements.

The optional repair reasoning setting resolves at the same boundary. Repair uses the configured provider's reasoning field, and inherits global reasoning or the provider default when the repair setting is unset.

Use fixed outputs to prove invalid input, clarification, model failure, first-pass success, repair after failure, and budget exhaustion without live credentials. Separately run a live generation from a clean checkout. The independent workout runner must pass against the resulting package without a human editing the source, relaxing a check, or supplying the reference implementation. A first-pass live success is valid. The deterministic repair test supplies reproducible evidence for the failure path.
