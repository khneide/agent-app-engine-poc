# Agent app engine

A service an expert agent can use to build a durable app for a user. The consuming agent decides when an app would help and describes the behavior it needs. The build service turns that specification into an independently runnable PocketBase + HTMX app. A user can open the app directly, and an authorized client can call the operations the app exposes.

This workspace currently contains the design and specifications for a local proof of concept. The first experiment starts with a hand-authored OpenSpec. It succeeds when the builder can produce a working package, then revise it while preserving records entered under the first revision.

## Project guide

| Document | Use it to answer |
| --- | --- |
| [PoC brief](docs/poc.md) | What are we trying to prove, and what would count as success? |
| [Decision log](docs/decisions.md) | Which choices are settled, proposed for the trial, or deferred? |
| [Development process](docs/development.md) | What should we build first, and how will we verify each milestone? |
| [Engine OpenSpec](openspec/specs/app-build/spec.md) | What behavior does the build service owe its callers? |
| [Workout app OpenSpec](examples/workout-tracker/openspec/specs/workout-tracking/spec.md) | What does an example caller actually submit? |
| [Agent instructions](AGENTS.md) | How should a coding agent work in this repository? |

## Validate the specifications

From the project root, run these checks with the OpenSpec CLI:

```sh
openspec validate app-build --type spec --strict --no-interactive
(cd examples/workout-tracker && openspec validate workout-tracking --type spec --strict --no-interactive)
```

The example has its own OpenSpec root so it can be submitted as input to the engine. These checks validate the documents' structure. The milestones add executable checks against a running package. [OpenSpec CLI](https://github.com/Fission-AI/OpenSpec/blob/main/docs/cli.md)
