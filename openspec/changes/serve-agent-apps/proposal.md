# Build and operate local apps from ChatGPT

## Why

The engine can generate, verify, deploy, and revise a package through local commands. An agent still needs a human to supply an executable acceptance runner, start the deployment, and tell it where to connect. Milestone 5 asks whether a person can describe an unfamiliar app to a consuming agent, use it in another conversation, and change it after entering records.

## What Changes

- Deliver a consumer skill that helps ChatGPT decide when an app is useful, discover an existing fit, and turn an authorized creation or revision request into a behavioral OpenSpec. [Skill source](../../../clients/chatgpt/skills/design-app/SKILL.md)
- Accept a behavioral OpenSpec as the only required input for a new app. Derive and freeze executable acceptance checks independently before implementation begins.
- Expose asynchronous builds, conditional deployments, app discovery, and calls to app-declared operations through one local Streamable HTTP MCP server. Package the skill for ChatGPT and use Hermes for the live milestone trials.
- Have ChatGPT deploy a passing revision by default when asked to build or update an app. Submission, deployment, and writing user records remain separate calls.
- Prove the flow with an unfamiliar app in the existing local, single-user, structured-data scope. Hermes connects directly over loopback. Keep a private tunnel connection path for ChatGPT. Application authentication is outside this milestone.

## Capabilities

### Modified Capabilities

- `app-build` gains service-derived acceptance checks for initial and revision builds.

### New Capabilities

- `app-consumer` defines how the skill chooses between answering, suggesting, using, revising, and creating, and how it writes a spec from the user's intended actions.
- `app-service` defines the public tools for requesting work, finding a running app, discovering its current operations, and using or updating it across conversations.

## Impact

The service reuses the existing validator, generation workflow, verifier, and local deployment implementation. The CLI and hand-authored runner remain useful for deterministic regression checks. The consuming client needs one MCP connection for all deployed apps. The [design](design.md) gives the proposed tool signatures and the [tasks](tasks.md) define the implementation and live exit checks.
