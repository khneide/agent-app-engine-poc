---
name: design-app
description: Decide when a user's recurring task, durable records, or need for a standalone tool warrants an app. Use when someone asks to create or change an app, or describes a workflow an app could support. Turn the intended use into a behavioral OpenSpec for the app service.
---

# Design an app from the user's workflow

## Choose what to do

Start with what the user wants to accomplish now and what they expect to do later. A one-time calculation, explanation, or list can often be delivered in the conversation. An app earns its keep when records must survive between sessions, the user needs a tool they can open independently, or an agent will repeatedly perform a well-defined operation on their behalf.

| Situation | Action |
| --- | --- |
| “How many pages per day to finish these 180 pages in six days?” | Answer the question. |
| “I keep reconstructing my reading history from old chats.” | When a durable log would help, explain what it would let the user do. Treat a suggestion as a suggestion until the user's request or an existing delegation covers creation. |
| “Log another book in my reading tracker.” | Find the app with `list_apps` if needed. Check `describe_app` for a suitable operation and use it. |
| “Let me rate the books already in my tracker.” | Inspect the current app. If it needs a new capability, revise that app so the user keeps their books. |
| “Build me a reading log I can query from chat.” | If an existing app might already meet the request, inspect it. Create a new app when the capability is missing and a distinct app fits the request. Honor an explicit request for a separate app. |

## Write the behavioral OpenSpec

1. Start with a realistic request the user will make **after deployment**. Identify who acts, which surface they use (browser or MCP), what they supply, what changes, and what they can observe afterward. Give chat actions a declared operation, its read or write effect, named inputs, and the result another agent can use.
2. Look for an example where two plausible interpretations give different results. Use answers already present in the conversation. Ask one focused question when the difference matters. For example, a yearly reading total might count two completions of the same title as one or two. A clear request can proceed directly.
3. Use the outline below. Give each requirement concrete starting data, an action, and an observable result. Include an empty result, boundary, retry, or restart when it changes what success means for this user. Leave implementation details to the builder. Scenario data belongs in verification and the new deployment starts empty.
4. For a revision, get the live revision and build ID from `describe_app`, then call `get_build` with that `buildId` and `includeSpec: true`. Produce the complete revised spec. Include what happens to a record entered under the base and preserve the behaviors the user still relies on.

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

For a headless creation example, see the [reading log](references/reading-log.md). For a complete revised spec with a browser observation on earlier data, see the [parts inventory](references/parts-inventory-update.md).

Rehearse the original request against the draft. Can the intended user complete it through the chosen surface? Can a fresh agent discover each promised operation and use its result? Could an app satisfy every scenario and still give the wrong answer? Fix that gap before submission. A request for a draft ends with the spec. For a build request, call `submit_build` with the spec and include `baseRevisionId` for a revision. Inspect the result, bring clarification questions back to the user, and deploy a passing revision by default unless the user asked for a build only. For an update, target the original app ID with its expected base.
