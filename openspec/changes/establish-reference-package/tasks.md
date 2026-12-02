# Milestone 1 assignments

The commands below are deliverables of the implementation tasks. Both assignments use the [shared contract](design.md) and the [workout spec](../../../examples/workout-tracker/openspec/specs/workout-tracking/spec.md).

## 1. Reference package

- [x] 1.1 Build the package, migrations, launch entry point, and readiness route. Start it with the documented port and disposable data directory and check `curl -fsS http://127.0.0.1:<port>/healthz`.
- [x] 1.2 Implement logging and history in the web form and expose the weekly total through the UI and MCP. Exercise the mixed-set scenario through both surfaces and smoke-test a restart.

## 2. Independent acceptance runner

- [x] 2.1 Implement `acceptance/workout-tracker/check --package <directory>` from the public contract. Verify bounded startup, diagnostics for a failing launcher, clean shutdown, and reuse of the scenario's data directory after restart.
- [x] 2.2 Exercise every workout scenario through the browser and an MCP client. Verify the runner takes its candidate from the command line and can run against a package outside the repository.

## 3. Integration and exit evidence

- [x] 3.1 Run the acceptance command against the reference package, a disposable copy with the warm-up counting defect, and the original package again. Capture pass, specific assertion failure, and pass. [Observed results and reproduction](evidence.md)
- [x] 3.2 Add verified preparation, launch, and acceptance commands to the root README. Run them from a clean workspace and report the results alongside strict validation of the engine and example specs. [Clean-checkout results](evidence.md#clean-checkout)
