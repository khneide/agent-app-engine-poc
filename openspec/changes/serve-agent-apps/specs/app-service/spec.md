## ADDED Requirements

### Requirement: Submit and inspect builds through one MCP connection
The service SHALL expose `submit_build`, `get_build`, `deploy_app`, `list_apps`, `describe_app`, `query_app`, and `change_app_data` through a stable Streamable HTTP MCP endpoint. A valid submission SHALL receive a durable build ID before generation finishes. Inspection SHALL report progress, an actionable failure or clarification, or the verified revision and acceptance results. Build completion alone SHALL have no effect on live deployments or user records.

#### Scenario: A client disconnects during generation
- **WHEN** the client submits a valid spec and disconnects after receiving a build ID
- **THEN** generation continues and a later connection can inspect the same build and terminal outcome
- **AND** retrying the same submission with the same request ID returns the original build ID, while reusing that ID for different input returns a conflict

#### Scenario: Poll with a summary and retrieve full evidence on demand
- **GIVEN** an MCP client has a retained build ID
- **WHEN** the client requests `view: "summary"` from `get_build`
- **THEN** the service returns the build status and available stage and revision identifiers, with a clarification excerpt or bounded diagnostics and failure counts when applicable
- **AND** `view: "full"` or an omitted view returns the complete stored build record
- **AND** `includeSpec: true` returns the exact accepted spec in either view

#### Scenario: Invalid input is rejected before work is queued
- **WHEN** the client submits a document that fails strict OpenSpec validation
- **THEN** the service returns the validator diagnostics without assigning a build ID or queuing model work

#### Scenario: Submit and replay an additive revision
- **GIVEN** a published base has an accepted spec
- **WHEN** the client submits `appendToBase` with new requirement blocks and a `baseRevisionId`
- **THEN** the service validates the complete assembled spec and returns its build ID
- **AND** `get_build` with `includeSpec: true` returns the assembled spec, including the unchanged prior requirement blocks
- **AND** the same request ID and identical inputs recover that build ID
- **AND** reusing the request ID for different additions, Purpose prose, base revision, or submission mode returns a conflict

#### Scenario: An additive submission is missing a base or includes a complete spec
- **WHEN** the client submits `appendToBase` without `baseRevisionId` or alongside `spec`
- **THEN** the service reports which inputs to supply without assigning a build ID or queuing model work

#### Scenario: Corrected input follows a clarification
- **GIVEN** a retained build needs clarification before implementation
- **WHEN** the caller submits corrected input as a new request
- **THEN** the service creates a separate build and keeps the first spec and its question inspectable

#### Scenario: The service restarts after an interrupted build
- **GIVEN** a service process stopped before an accepted build reached a terminal result
- **WHEN** the service starts again with the same state directory
- **THEN** the caller can inspect the original build ID, spec, last stage, and interruption diagnostic
- **AND** retrying the interrupted submission with its original request ID still identifies that build

#### Scenario: A request comes from a foreign origin
- **WHEN** a request to the local endpoint has a non-loopback Host or a foreign Origin
- **THEN** the service returns HTTP 403 before dispatching any MCP tool

#### Scenario: Connect the local single-user service to ChatGPT
- **GIVEN** the local MCP endpoint is reachable through a private tunnel and the ChatGPT workspace permits custom MCP writes
- **WHEN** the user connects the endpoint with no application authentication
- **THEN** ChatGPT can discover the seven public tools and use the same connection to build, deploy, and operate apps

### Requirement: Deploy and rediscover a durable app
The service SHALL manage the process and data directory for each app ID. It SHALL deploy only an exact verified revision and report readiness, live revision, and available surfaces. Newly deployed apps SHALL start with empty user data. App lookup SHALL work across conversations and service restarts.

#### Scenario: A build request leads to a running app
- **WHEN** ChatGPT is asked to build an app and its submitted build passes
- **THEN** the normal consumer flow calls `deploy_app` with the chosen app ID and passing revision without a separate deployment prompt from the user
- **AND** the tool returns the running app's identity and a local browser URL if it exposes a UI
- **AND** repeating the deployment reuses the same app, tested package, and records

#### Scenario: A new conversation finds the app after a service restart
- **GIVEN** the user wrote a record to a running app and the local service was gracefully restarted
- **WHEN** a fresh client connection calls `list_apps` and `describe_app`
- **THEN** it can identify the app by name and ID and discover its live revision and operations
- **AND** a read through the discovered operation returns the original record exactly once

#### Scenario: Deploy the same revision to two app IDs
- **WHEN** the caller deploys a passing revision to two distinct app IDs and writes a record in the first
- **THEN** discovery identifies both named apps
- **AND** the first shows the record once and the second remains empty

#### Scenario: A cataloged app has an uncertain process after interruption
- **GIVEN** a previously deployed app's running guard is still present after service interruption
- **WHEN** the service starts with the same state directory
- **THEN** discovery reports that app as unavailable with its committed revision and the guard diagnostic
- **AND** another app with no outstanding guard can still serve

#### Scenario: A replacement declares an invalid app surface
- **GIVEN** a passing package prepared for standalone deployment declares an invalid gateway path
- **WHEN** the caller attempts to replace a running app with the package
- **THEN** the service rejects the declaration before stopping the previous process

### Requirement: Discover and call only declared operations on the live app
The service SHALL resolve the target by app ID and expose the live revision's MCP operation names, descriptions, input schemas, available output schemas, and declared read or write effects through `describe_app`. It SHALL validate arguments and effects before forwarding an allowed call to that app's MCP endpoint, and return its model-readable result or diagnostic. App deployment or replacement SHALL NOT require refreshing the gateway's top-level tool list or registering another connection.

#### Scenario: Discover and use an unfamiliar operation
- **GIVEN** a client knows the app ID but has no prior knowledge of its domain
- **WHEN** it calls `describe_app` and then `query_app` with a discovered read operation and matching arguments
- **THEN** it receives the result from the selected app's live data
- **AND** another app deployed from the same revision retains its own independent records

#### Scenario: A client sends a write through the read tool
- **WHEN** a client requests a write operation through `query_app`, names an undeclared operation, or supplies arguments outside the live input schema
- **THEN** the service returns an actionable diagnostic before forwarding the call and the app's records remain unchanged

#### Scenario: A package has a browser surface only
- **GIVEN** a live package declares a browser surface without an MCP endpoint
- **WHEN** the client describes the app
- **THEN** the result includes the browser URL and an empty operation list
- **AND** attempts to query an operation receive a diagnostic that the app has no MCP surface

#### Scenario: A running revision changes an existing operation schema
- **GIVEN** the client discovered an operation before an update
- **WHEN** it calls that operation with arguments that match the previous schema but fail the current schema
- **THEN** the service returns the validation diagnostic before forwarding the call
- **AND** the same service connection can describe the revised operations and use their current schemas

### Requirement: Commit and replay writes with app records
Forwarded writes SHALL require replay support. The app SHALL commit the effect and receipt together in its database, keyed by the request ID and bound to the operation and canonical arguments. An identical retry SHALL return the recorded result.

#### Scenario: A write result is lost and the client retries
- **GIVEN** `change_app_data` committed a declared write but the client missed the response
- **WHEN** the client retries with the same app ID, request ID, operation, and arguments
- **THEN** it receives the recorded outcome and the write has exactly one effect, including after restart
- **AND** reusing that request ID for different input returns a conflict

#### Scenario: Two clients submit the same write concurrently
- **GIVEN** the two calls use the same app ID and request ID
- **WHEN** the calls name the same operation and give equivalent arguments
- **THEN** both calls return the same saved outcome
- **AND** an independent read sees exactly one effect

#### Scenario: A write fails while recording its effect
- **WHEN** an operation saves a record and then raises an error inside its write transaction
- **THEN** the operation returns a diagnostic and the record and receipt are both absent
- **AND** a subsequent valid write can use the request ID

#### Scenario: An app nests its write receipt inside structured content
- **WHEN** an app returns the write helper's result inside `structuredContent`
- **THEN** the service reports that the full helper result belongs directly in the JSON-RPC result
- **AND** the service returns a diagnostic instead of a successful write response

### Requirement: Update a running app from a later conversation
The service SHALL let a caller retrieve the deployed revision's accepted spec and identity, build a verified revision from that base, and deploy the update to the same app ID with the expected base. It SHALL manage the stop and restart of the app, preserve its records, and expose the winning revision's operations.

#### Scenario: Change an app that already contains user records
- **WHEN** the user requests a compatible change in a fresh conversation
- **THEN** ChatGPT can retrieve the current spec, submit the complete revised spec with its base ID, and deploy the passing revision to the same app with the matching expected base
- **AND** discovery through the original connection shows the revised operations and the changed behavior works on records entered before the update

#### Scenario: An update is stale
- **WHEN** another revision has already won before a conditional deployment
- **THEN** the service returns the current and expected revisions and the winner continues serving

#### Scenario: An update fails after changing stored data
- **WHEN** a matching update fails during startup after changing data
- **THEN** the service reports the failure, restores the prior records, and resumes serving the prior revision if it can start
- **AND** an unsuccessful recovery is visible in app status
