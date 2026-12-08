# Development process

Work in small changes that leave a verifiable result. Start with the [success criteria](poc.md#success-evidence). Use the [engine spec](../openspec/specs/app-build/spec.md) for the service and the [workout spec](../examples/workout-tracker/openspec/specs/workout-tracking/spec.md) as a client submission.

## Milestones

| Milestone | Deliverable | Exit check |
| --- | --- | --- |
| 1. Establish the reference | A reference app built directly from the workout spec and a separate executable acceptance runner. See the [implementation assignments](../openspec/changes/establish-reference-package/tasks.md). | From a clean checkout, launch with an empty data directory. Log sets through the UI, restart, and check history and totals through the specified surfaces. Temporarily break the warm-up calculation and confirm the runner detects it. Restore the correct behavior. |
| 2. Prove the package lifecycle | Implement spec validation, build records, package storage by revision, and local deployment. Use the reference package as a test fixture while generation is under development. See the [implementation tasks](../openspec/changes/prove-package-lifecycle/tasks.md). | Invalid input produces diagnostics before a model call. Start the fixture, write a record, stop it, and redeploy the same revision. The app retains exactly that record. Test and live data use separate directories. |
| 3. Generate a package | Implement planning and coding in the build workflow. Give the builder the accepted spec, stack skills, and a workspace. Capture design, tasks, source, test results, and package identity. See the [implementation tasks](../openspec/changes/generate-app-package/tasks.md). | Build from an empty workspace without exposing the reference implementation. Run the same independent runner against the generated package. Exercise a failing check and bounded repair. Publish a revision only after the package passes. |
| 4. Revise a used app | Start with the deployed revision, its source, and a change in behavior. Build the new version and apply any necessary migration to the existing deployment. See the [implementation tasks](../openspec/changes/revise-used-app/tasks.md). | Change the workout summary to also report working sets per exercise. Verify the new totals against records entered under revision one. Original history and totals still satisfy the original scenarios. A stale base revision produces a conflict. |
| 5. Serve apps through MCP | Package a [skill for deciding when to create an app and writing its spec](../clients/chatgpt/skills/design-app/SKILL.md) for ChatGPT. Derive independent checks and expose build, deployment, discovery, and app use through one local MCP connection. See the [service proposal](../openspec/changes/serve-agent-apps/proposal.md). | Hermes created an ink swatch log, wrote one swatch, found it after restart in a fresh chat, and deployed and used a filter that worked on the original record. The [verification record](../openspec/changes/serve-agent-apps/evidence.md) also covers the skill comparison and clean-workspace setup. |

For milestone 4, enter one squat working set, one row working set, and one squat warm-up in the same week under the [original workout spec](../examples/workout-tracker/openspec/specs/workout-tracking/spec.md). The [revised submission](../examples/workout-tracker/revisions/by-exercise/openspec/specs/workout-tracking/spec.md) keeps the original total of two and adds one squat and one row to the breakdown. Check those results in the browser and through MCP before adding any records under the new revision.

## Skill references for implementation

The project-local copies live in `.agents/skills/`. The table records each upstream revision. The local PocketBase deployment examples generate their example encryption key with OpenSSL.

| Installed skills | Upstream revision |
| --- | --- |
| [pocketbase-best-practices](../.agents/skills/pocketbase-best-practices/SKILL.md) | [greendesertsnow/pocketbase-skills at 6565fa0](https://github.com/greendesertsnow/pocketbase-skills/tree/6565fa03a8356bfc3127b1e7d086787a19e71813/skills/pocketbase-best-practices) |
| [htmx-guidance](../.agents/skills/htmx-guidance/SKILL.md), [htmx-debugging](../.agents/skills/htmx-debugging/SKILL.md) | [bigskysoftware/htmx 4.0.2 at b3ad39a](https://github.com/bigskysoftware/htmx/tree/b3ad39a947fe6ee48dd5e9958959e24964dac430/dist/skills) |
| [mastra](../.agents/skills/mastra/SKILL.md) | [mastra-ai/skills at c3d736d](https://github.com/mastra-ai/skills/tree/c3d736d05ed950b679cbd34842a851d867534cf7/skills/mastra) |

- **PocketBase app code (milestones 1 and 3).** The community `pocketbase-best-practices` skill covers collections, migrations, and server-side hooks. Its author documents coverage through PocketBase 0.40 and JS SDK 0.28. Review the relevant rules against the selected binary’s `pb_data/types.d.ts` and upstream JS documentation before giving them to the builder. PocketBase hooks run in Goja and have a different set of APIs from Node.js. [Community skill](https://github.com/greendesertsnow/pocketbase-skills/tree/main/skills/pocketbase-best-practices) · [PocketBase JavaScript guide](https://pocketbase.io/docs/js-overview/)
- **HTMX app UI (milestones 1 and 3).** For a 4.x runtime, the official package includes `htmx-guidance` for markup and `htmx-debugging` for request and swap failures in `dist/skills/`. Pin the package so its guidance matches the app. When a repair touches shared code, exercise another caller as well as the failing scenario. [HTMX skill inventory](https://four.htmx.org/docs/editor-support/) · [Maintainer’s AI-assisted debugging example](https://htmx.org/essays/working-with-ai/)
- **Mastra engine development (milestone 3).** Use the upstream Mastra skill when implementing the build workflow. Installed Mastra packages include version-matched `dist/docs/SKILL.md` and references. The generated app’s builder workspace only needs the skills relevant to its target stack. [Mastra’s skill and CLI](https://mastra.ai/docs/develop#mastra-skills) · [Embedded documentation](https://mastra.ai/reference/build-with-ai)

## Build workflow

1. Validate the submitted OpenSpec and return structured diagnostics for invalid input. For a valid submission, preserve the accepted input for the lifetime of the build.
2. Derive implementation tasks from the spec and design. Use stack skills for PocketBase migrations and operations, HTMX templates, and package conventions. If clarification would change observable behavior, return the question to the client.
3. Implement the tasks in a build workspace. Keep app-specific code in the package. Keep generic runtime and build code in the engine.
4. Start the candidate with disposable data and run its executable acceptance checks. Send failures to the builder with the scenario, expected result, observed result, and relevant logs. Stop and return diagnostics when the repair budget is exhausted.
5. Identify and store the tested package. A later deployment request chooses that revision and the target app. Keep deployment retries safe against duplicate effects.

## Code, tests, and documentation

Use the smallest module boundary that permits a caller to exercise a real operation independently. A workflow step, HTTP handler, and local command should call the same validator or deployment implementation whenever they implement the same contract. Test important behavior at those boundaries before extracting extra layers.

Keep two verification paths. The fast path uses fixed builder outputs and covers invalid specs, failed checks, exhausted repairs, and repeat deployments without a model call. The live path starts from a spec, runs the model, and exercises a real generated package. Record the model and skill versions, base revision, generated source, and test results so a failed check can be rerun against the exact candidate. Keep model credentials outside the build artifacts.

For each completed milestone, update the README with commands that a developer can run from a clean checkout. Document prerequisites, the smallest successful invocation, the expected observable result, and how to inspect a failure. Update the decision log when evidence changes a design choice. A generated task checklist records progress. An acceptance result comes from exercising the app.
