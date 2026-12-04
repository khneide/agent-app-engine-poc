---
name: design-app
description: Guide recurring record-keeping across chats and decisions to use, build, or update an app. Use when asked to show or open an existing app or to submit or inspect an app build. Ask about unresolved outcomes and turn clear app behavior into strict OpenSpec.
---

# Design an app from the user's workflow

## Choose what to do

Start with what the user wants to accomplish now and what they expect to do later. A one-time calculation, explanation, or list can often be delivered in the conversation. An app earns its keep when records must survive between sessions, the user needs a tool they can open independently, or an agent will repeatedly perform a well-defined operation on their behalf.

| Situation | Action |
| --- | --- |
| “How many pages per day to finish these 180 pages in six days?” | Answer the question. |
| “I keep reconstructing my reading history from old chats.” | Recommend a durable log and explain what the user could retrieve from it. Advice can end with that recommendation. Discover existing apps when their capabilities would change the advice. Wait for a request or existing delegation before creating one. |
| “Log another book in my reading tracker.” | Find the app with `list_apps` if needed. Check `describe_app` for a suitable operation and use it. |
| “Let me rate the books already in my tracker.” | Inspect the current app. If it needs a new capability, revise that app so the user keeps their books. |
| “Build me a reading log I can query from chat.” | If an existing app might already meet the request, inspect it. Create a new app when the capability is missing and a distinct app fits the request. Honor an explicit request for a separate app. |

For an existing app, use `describe_app` to get the current operation and argument schema. Call `query_app` for reads and `change_app_data` for writes. Read a successful call's app output from `result`. Assign each intended write a fresh `requestId`. If its response is lost, retry with the same app, operation, arguments, and ID. If the app is unavailable, report its diagnostic and keep its identity for a later retry.

Include the `arguments` object even when a read takes no inputs. For example, if `describe_app` lists a no-input `listSwatches` read for `ink-swatch-log`, pass this object to `query_app`.

```json
{"appId": "ink-swatch-log", "operation": "listSwatches", "arguments": {}}
```

## Show or open an existing app

For “show me the app” or “give me the URL,” find the app if needed and call `describe_app` for its current availability and surfaces. For a ready app, share a browser link only when the current description or just-completed successful deployment explicitly returns `browserURL`. Use that exact URL. Refresh it through `describe_app` on a later request because the loopback URL can change after restart.

If a ready app has only MCP, explain that the user can use it through chat and give a concrete example from its discovered operations. When asked to see the app or its records, use an appropriate discovered read and present the live result directly in chat. If the user asks to add a browser page to that app, follow the revision workflow below. Specify how the new page uses records already saved in the app. Use the original app ID when deploying a tested revision and honor any request to leave it undeployed.

## Write the behavioral OpenSpec

1. Start with a realistic request the user will make **after deployment**. Identify who acts, which surface they use (browser or MCP), what they supply, what changes, and what they can observe afterward. Give chat actions a declared operation, its read or write effect, named inputs, and the result another agent can use.
2. Before submitting a build, work through the user's example with each plausible rule. If the rules give different results and the conversation leaves the choice open, ask which result the user expects and wait for their answer before submitting. Ask one focused question using the example, such as “If you finish the same book twice, should the total be 1 or 2?” Proceed directly when the intended result is clear.
3. Use the outline below. Keep each new or edited requirement body comfortably under 500 characters. Strict OpenSpec rejects bodies longer than 500 characters. State one behavior per requirement and put concrete examples and relevant edge cases in Given/When/Then scenarios. Include an empty result, boundary, retry, or restart when it changes what success means for this user. Leave implementation details to the builder. Scenario data belongs in verification and the new deployment starts empty.
4. For a revision, get the live revision and build ID from `describe_app`, then retrieve its accepted spec with `get_build` and `includeSpec: true`. Use `view: "summary"` when the tool schema offers it. Check which existing requirements the request affects. If all can stay as written, draft only new requirement blocks and replacement Purpose prose if needed. Add a scenario that creates a concrete record under the base and shows the expected behavior after the update. The builder inspects the existing implementation and decides how to change it.

```markdown
# [App name] Specification

## Purpose
[Who will use the app, for what outcome?]

## Requirements

### Requirement: [User-visible capability]
The app SHALL [provide a behavior through the requested surface].

#### Scenario: [An outcome the user can recognize]
- **GIVEN** [concrete starting state]
- **WHEN** [actor takes an action with example inputs]
- **THEN** [exact visible or returned result]
```

For a visual change, specify the smallest observable outcome that fulfills the request. A swatch page can require one row per saved swatch with its name in the saved family's color. Use representative RGB hex values in the scenario to make the color checkable, and leave any unspecified palette and fallback choices to the builder.

```markdown
#### Scenario: Earlier swatches with the same name show their own family colors
- **GIVEN** the user saved two `River Ink` swatches under the base revision, one `blue` and one `red`
- **WHEN** the user opens the swatch page in the updated app
- **THEN** the page shows two rows for `River Ink`, with the name rendered in `#1e3a8a` for the blue swatch and `#9e2b25` for the red swatch
```

For a headless creation example, see the [reading log](references/reading-log.md). For a complete revised spec with a browser observation on earlier data, see the [parts inventory](references/parts-inventory-update.md).

Rehearse the original request against the draft. Can the intended user complete it through the chosen surface? Can a fresh agent discover each promised operation and use its result? Could an app satisfy every scenario and still give the wrong answer? Fix that gap before submission. A request for a draft ends with the spec.

## Submit and deploy

1. Call `submit_build` with a `requestId`. For an update, also send the live revision as `baseRevisionId` and keep that value for deployment.
   - For new capabilities that leave all existing requirements intact, use `appendToBase` when the tool advertises it. Put the new blocks in `appendToBase.requirements`, beginning with the first `### Requirement:` heading. Put replacement Purpose prose in `appendToBase.purpose` only if needed. Omit `spec`. The gateway copies the existing requirement and scenario blocks verbatim.
   - For a new app, an update that changes an existing requirement, or a gateway that lacks `appendToBase`, send a complete `spec`. Copy unaffected blocks from the accepted spec verbatim, including headings, steps, and quoted examples. Compare the revision with the accepted spec before submission and restore incidental edits.
   - If the client rejects the JSON or arguments before invocation, use its diagnostic and the advertised schema to correct the call. In a wrapper with `name` and `arguments` fields, put both in the same entry. Retry through the installed MCP tool with the same submission inputs and request ID.
   - If the submission reply is missing or delivery is uncertain, replay the exact inputs and request ID to recover the build ID. If the engine returns an input diagnostic, address the reported issue before submitting changed inputs with a new ID.
2. Keep the returned `buildId` and inspect progress with `get_build`. Use `view: "summary"` when the tool schema offers it. An older gateway accepts just the `buildId` for polling. If it is still pending when the turn ends, report the ID so you can resume inspection.
3. After a build passes, send its `revisionId` to `deploy_app` unless the user asked for a build only. For a new app, choose a stable `appId` and a display `name`. For an update, send the original `appId`, the passing build's `revisionId`, and the exact `baseRevisionId` from the submission as `expectedBase`. If deployment reports a conflict, inspect the current app before preparing a new build based on its live revision.

An update uses these `deploy_app` arguments. Substitute the app's ID and the revision IDs from the build.

```json
{
  "appId": "ink-swatch-log",
  "revisionId": "rev-00000000-0000-4000-8000-000000000002",
  "expectedBase": "rev-00000000-0000-4000-8000-000000000001"
}
```

### Verify the deployed result

After deployment succeeds, check the requested outcome on the live revision. For a browser change, open its reported `browserURL` with available browser tooling. For example, check which values share a visible row, the row order when specified, and the computed text color in each row when color is requested. A successful HTTP fetch shows the page responds, and HTML shows its declared styles. If you cannot inspect the rendered page, say which visual outcomes remain unchecked.

When feasible, use a successful live read to confirm known records saved under the base revision. Retry a rejected read with corrected inputs when possible, and report the diagnostic if the read remains blocked. Only write live records the user asked you to save.

Report the build ID and status, and the revision ID once available. Attribute build checks to the tested package and live observations to the deployed revision. For a build-only request, give the build result and leave the revision undeployed.

### Inspect a failed or blocked build

Start with the `get_build` summary when supported. Request `view: "full"` if the summary omits details you need from the question, check results, or attempts. Report the build ID and failed stage, then the diagnostic. For a failed check, give the expected and observed behavior, including the source operation and returned item count when available. State a cause only when the evidence supports it. For example, a short list shows how many items the read returned. Claims about writes or stored records need their own evidence.

The engine handles correction of rejected check plans and repair of failed candidates. Preserve a valid, clear spec through planning, provider, and candidate failures. Correct the spec only when validation identifies invalid input or the spec leaves the user's intended behavior unclear or misstated. Bring any unresolved `needs-clarification` question to the user. Submit the complete corrected spec with a new `requestId` once the intended behavior is clear.

A request to inspect a failure ends with the findings. For an explicitly requested fresh attempt of the same build, retrieve the exact accepted spec with `includeSpec: true` and submit it against the original base, if any, with a new `requestId`.

Treat editing this skill as a separate task that requires an explicit request.
