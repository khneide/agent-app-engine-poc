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

## 4. Prove the consumer experience

- [ ] 4.1 Document the service start command, prerequisites, state directory, no-auth tunnel connection, and observable results in the README. Exercise the normal entry point from a clean workspace. Run the strict OpenSpec validations and deterministic engine and acceptance tests.
- [ ] 4.2 Run a live ChatGPT conversation against one registered service. Choose a previously unseen domain and submit only a behavioral spec. Build and deploy it, discover and use an app-specific write, and independently observe the result. Keep the generated code and checks as produced.
- [ ] 4.3 Restart the service and open a fresh chat. Rediscover the app and read the same data. Request an update that applies to an existing record, deploy it to the same app, and exercise the changed behavior. Record the tool calls, exact before/after results, and whether ChatGPT requested any confirmations.
