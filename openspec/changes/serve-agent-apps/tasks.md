# Milestone 5 implementation tasks

## 1. Derive and freeze acceptance checks

- [x] 1.1 Implement the independent verification planner and trusted interpreter for declared app operations, browser observations, assertions, and restarts. Retain the accepted spec, scenario coverage, check identity, and results. Exercise ambiguity and unsupported scenarios before builder work.
- [x] 1.2 Run a real candidate that acknowledges a write but loses the record on restart. Prove the derived checks catch it and a repair is evaluated against the same checks. Exercise a revision that succeeds on new records but fails on base-created records. [Integration checks](../../../acceptance/workout-tracker/derived-repair.test.mjs)

## 2. Serve builds and deployments

- [x] 2.1 Implement MCP build submission and inspection over the existing engine functions. Check invalid input, disconnect and poll, identical and conflicting submission retries, clarification and corrected resubmission, and inspection after service restart.
- [x] 2.2 Manage deployments, process lifetimes, app names and discovery in a persistent state directory. Test a fresh deployment, graceful service restart, separate app IDs, stale and failed updates, return to the prior revision after failed startup, and availability diagnostics. [Integration checks](../../../acceptance/workout-tracker/service-deploy.test.mjs)

## 3. Operate apps through the gateway

- [x] 3.1 Discover live app tools and validate their effects and schemas. Exercise a real MCP read and write, invalid arguments, a write through the read tool, a UI-only package, and discovery of revised operations through the same client connection. [Integration checks](../../../acceptance/workout-tracker/service-operations.test.mjs)
- [x] 3.2 Carry a request ID through each app write and store the receipt with its effect. Exercise concurrent identical writes, a lost response, replay after restart, and a conflicting reuse. Verify the stored record count through an independent read. [Integration checks](../../../acceptance/workout-tracker/service-operations.test.mjs)

## 4. Deliver the consumer skill

- [x] 4.1 Author the [consumer skill](../../../clients/chatgpt/skills/design-app/SKILL.md) with creation criteria, existing-app discovery, a spec outline, and worked creation and revision examples from two domains.
- [x] 4.2 Package the skill for ChatGPT alongside the private MCP connection. In a fresh Hermes chat, verify that an ordinary creation or revision request activates the shared skill and can use the gateway tools over loopback. [Verification](evidence.md#consumer-packaging-and-activation)
- [x] 4.3 Compare fresh Hermes conversations with and without the skill on held-out requests covering a direct answer, suggestion, existing operation, creation, and revision. Include a consequential ambiguity and a request whose answer is already clear. Compare tool calls and resulting behavior against the user's intended outcome. [Verification](evidence.md#held-out-consumer-comparison)

## 5. Prove the consumer experience

- [x] 5.1 Document the service start command, prerequisites, state directory, no-auth tunnel connection, skill setup, and observable results in the README. Exercise the normal entry point from a clean workspace. Run the strict OpenSpec validations and deterministic engine and acceptance tests. [Verification](evidence.md#clean-workspace-service-verification)
- [x] 5.2 Run a live Hermes conversation with the skill and one configured service connection. Choose a previously unseen domain and record the user's intended outcomes before submission. Have Hermes author and submit the spec, build and deploy the app, discover and use an app-specific write, and independently observe the result. Keep the generated code and checks as produced. [Verification](evidence.md#live-hermes-creation-and-write)
- [x] 5.3 Restart the service and open a fresh Hermes chat. Rediscover the app and read the same data. Request an update that applies to an existing record, deploy it to the same app, and exercise the changed behavior. Record the tool calls, exact before/after results, and whether Hermes requested any confirmations. [Verification](evidence.md#live-hermes-restart-and-revision)
