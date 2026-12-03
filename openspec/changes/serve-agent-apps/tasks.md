# Milestone 5 implementation tasks

## 1. Derive and freeze acceptance checks

- [ ] 1.1 Implement the independent verification planner and trusted interpreter for declared app operations, browser observations, assertions, and restarts. Retain the accepted spec, scenario coverage, check identity, and results. Exercise ambiguity and unsupported scenarios before builder work.
- [ ] 1.2 Run a real candidate that acknowledges a write but loses the record on restart. Prove the derived checks catch it and a repair is evaluated against the same checks. Exercise a revision that succeeds on new records but fails on base-created records.

## 2. Serve builds and deployments

- [ ] 2.1 Implement MCP build submission and inspection over the existing engine functions. Check invalid input, disconnect and poll, identical and conflicting submission retries, clarification and corrected resubmission, and inspection after service restart.
- [ ] 2.2 Manage deployments, process lifetimes, app names and discovery in a persistent state directory. Test a fresh deployment, graceful service restart, separate app IDs, stale and failed updates, return to the prior revision after failed startup, and availability diagnostics.

## 3. Operate apps through the gateway

- [ ] 3.1 Discover live app tools and validate their effects and schemas. Exercise a real MCP read and write, invalid arguments, a write through the read tool, a UI-only package, and discovery of revised operations through the same client connection.
- [ ] 3.2 Carry a request ID through each app write and store the receipt with its effect. Exercise concurrent identical writes, a lost response, replay after restart, and a conflicting reuse. Verify the stored record count through an independent read.

## 4. Deliver the consumer skill

- [x] 4.1 Author the [consumer skill](../../../clients/chatgpt/skills/design-app/SKILL.md) with creation criteria, existing-app discovery, a spec outline, and worked creation and revision examples from two domains.
- [ ] 4.2 Package the skill for ChatGPT alongside the MCP connection. In a fresh chat, verify that an ordinary creation or revision request activates the instructions and can use the tools.
- [ ] 4.3 Compare fresh conversations with and without the skill on held-out requests covering a direct answer, suggestion, existing operation, creation, and revision. Include a consequential ambiguity and a request whose answer is already clear. Compare tool calls and resulting behavior against the user's intended outcome.

## 5. Prove the consumer experience

- [ ] 5.1 Document the service start command, prerequisites, state directory, no-auth tunnel connection, skill setup, and observable results in the README. Exercise the normal entry point from a clean workspace. Run the strict OpenSpec validations and deterministic engine and acceptance tests.
- [ ] 5.2 Run a live ChatGPT conversation with the skill and one registered service. Choose a previously unseen domain and record the user's intended outcomes before submission. Have ChatGPT author and submit the spec, build and deploy the app, discover and use an app-specific write, and independently observe the result. Keep the generated code and checks as produced.
- [ ] 5.3 Restart the service and open a fresh chat. Rediscover the app and read the same data. Request an update that applies to an existing record, deploy it to the same app, and exercise the changed behavior. Record the tool calls, exact before/after results, and whether ChatGPT requested any confirmations.
