## ADDED Requirements

### Requirement: Submit and inspect builds through one MCP connection
The service SHALL expose `submit_build`, `get_build`, `deploy_app`, `list_apps`, `describe_app`, `query_app`, and `change_app_data` through a stable Streamable HTTP MCP endpoint. A valid submission SHALL receive a durable build ID before generation finishes. Inspection SHALL report progress, an actionable failure or clarification, or the verified revision and acceptance results. Build completion alone SHALL have no effect on live deployments or user records.

#### Scenario: A client disconnects during generation
- **WHEN** the client submits a valid spec and disconnects after receiving a build ID
- **THEN** generation continues and a later connection can inspect the same build and terminal outcome
- **AND** retrying the same submission with the same request ID returns the original build ID, while reusing that ID for different input returns a conflict

#### Scenario: Invalid input is rejected before work is queued
- **WHEN** the client submits a document that fails strict OpenSpec validation
- **THEN** the service returns the validator diagnostics without assigning a build ID or queuing model work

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

#### Scenario: A write result is lost and the client retries
- **GIVEN** `change_app_data` committed a declared write but the client missed the response
- **WHEN** the client retries with the same app ID, request ID, operation, and arguments
- **THEN** it receives the recorded outcome and the write has exactly one effect, including after restart
- **AND** reusing that request ID for different input returns a conflict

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
