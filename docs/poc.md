# Local proof of concept

## Hypothesis

A behavior specification with concrete acceptance scenarios is enough input for a model-assisted builder to generate and revise a useful, independent app on a fixed stack. The costly uncertainty is whether that input carries enough meaning for the resulting software to behave as requested.

The consuming agent is the product designer. For example, a wellness agent may decide during coaching that a durable tracker, plan viewer, or calculator would help. Its user can give feedback after using the app. The local experiment starts with a hand-authored spec so the quality of the wellness agent's decisions can be tested separately later.

## What goes through the service

1. A caller submits a behavioral OpenSpec with at least one surface and concrete examples of observable results. It can specify named operations and their inputs and outputs when another client will rely on them.
2. The service validates the input. A builder uses the accepted spec and PocketBase and HTMX skills to plan and implement the app. The builder's design and tasks belong to the build.
3. The service exercises the actual package against acceptance checks using disposable data. A passing build yields a revision identifying the exact tested package. The build record links the source, spec, and results.
4. A separate deployment operation starts that revision with the app's durable data. Initial user content is written through normal app operations. An update uses the prior revision and its source as the starting point.

The first four milestones exercise these contracts as local functions and commands. For the first remote consumer, the [milestone 5 proposal](../openspec/changes/serve-agent-apps/proposal.md) uses one MCP connection from ChatGPT for builds, deployment, and calls to running apps. The original REST sketch (`POST /v1/builds`, `GET /v1/builds/{id}`, and `POST /v1/apps`) remains an option for a later HTTP client.

## Success evidence

- A valid, hand-authored [workout spec](../examples/workout-tracker/openspec/specs/workout-tracking/spec.md) can produce a package from an empty build workspace. No one edits the generated implementation to get it to pass.
- A user records workout sets through the standalone web form. A separate client invokes the declared MCP operation. Both expose the results specified by the caller. Closing and restarting the app preserves the records.
- A small change in the requested behavior produces a new passing revision using the same engine. Deploying that revision over the original app preserves existing records and delivers the changed behavior.
- A malformed spec, a failed build, and a failed acceptance check each give the caller an actionable result. Only a passing revision is eligible for deployment.

This first exercise tests the spec, builder, and runtime. Usefulness in a real coaching conversation is a later test with the wellness agent. See the [decision log](decisions.md) for the longer-term service model and the [milestones](development.md) for the order of work.
