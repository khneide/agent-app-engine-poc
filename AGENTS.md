# Working on the agent app engine

Read the [PoC brief](docs/poc.md), the [decision log](docs/decisions.md), and the current milestone in the [development process](docs/development.md) before changing the engine. The root [engine spec](openspec/specs/app-build/spec.md) governs service behavior. Specs under `examples/` are inputs supplied by clients.

## Making a change

- Identify the behavior and milestone the change supports. Keep unrelated product features in the decision log until their own experiment.
- When a public behavior changes, update its OpenSpec scenario and executable check in the same change. When an architectural choice changes, record the reason in the decision log. Record proposed choices as proposals.
- Keep validation, packaging, starting an app, and verification callable independently. Reuse these implementations from workflow steps, HTTP handlers, and local commands. Introduce a shared abstraction when concrete callers need the same behavior.
- Keep app-specific behavior in the example or generated package. The engine must be able to build the workout app without built-in knowledge of workouts.
- Preserve the submitted spec and independent acceptance checks throughout a build. Provide the builder the spec and failure diagnostics. Keep reference implementation files and writable copies of the acceptance runner outside its workspace.
- Keep deployment separate from generating code and writing user records. A retry that deploys a tested revision must reuse that package and the target app's data directory.

## Verifying and documenting the result

Run the [README validation commands](README.md#validate-the-specifications) for the relevant specifications. As executable checks land, run the milestone's tests through its normal entry point. For a runtime or deployment change, exercise a real package, including existing data where relevant. Report which checks ran and any unverified behavior.

When introducing a runnable command, add its prerequisites, invocation, and observable result to the README and try it from a clean workspace. Keep build-specific logs and generated output with the build. Keep architecture decisions and reproducible examples in the repository.

## Git commit process

1. Inspect `git status --short --branch` and any existing staged changes before editing. Preserve other contributors' work, including their staging choices.
2. Give each commit one purpose that can be reviewed and reverted on its own. Keep a behavior change together with the spec, tests, and documentation that explain it.
3. Stage the intended paths with `git add -- <paths>`, or select individual hunks with `git add -p` when a file contains unrelated edits. Keep credentials, PocketBase user data, and local build output out of commits.
4. Review `git diff --cached` and run `git diff --cached --check`. Verify the behavior represented by the staged changes using the relevant README commands and milestone checks. If a check cannot run, report the gap.
5. Write an imperative subject using `type(scope): summary`, for example `feat(runtime): preserve records across restarts`. Use a commit body when the rationale or compatibility impact would be hard to infer from the diff.
6. After committing, inspect `git show --stat --oneline HEAD` and `git status --short --branch`. Confirm which changes landed and report any work still pending.
