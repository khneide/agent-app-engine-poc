# Milestone 2 verification

On 2026-12-02 a fresh `git clone --no-local` of `00123099b8e8340288c2c1e562afd46a18747527` started without the PocketBase binary, HTMX asset, or runner `node_modules`. The run used macOS ARM64, Python 3.9.6, Node.js 24.15.0, npm 11.6.1, and OpenSpec 1.17.0. Preparation verified the pinned checksums for PocketBase 0.40.6 and HTMX 4.0.2. `npm ci` installed Playwright 1.65.2 and MCP SDK 1.32.2 from the lockfile. The runner used Chrome Headless Shell 159.0.8154.6 installed into a fresh browser cache. [Preparation and runner commands](../../../README.md#run-the-workout-reference-package)

`node --test engine/*.test.mjs acceptance/workout-tracker/*.test.mjs` passed all 15 tests. The real workout lifecycle test used the verified revision with package digest `sha256:93536f2b77550e341f6cddb0abb63fcb60d626c9b01f835e0a5445375d51cc98`. It used fresh temporary engine state and separate CLI invocations for build and deployment. [Lifecycle commands](../../../README.md#build-and-deploy-a-tested-revision)

| Check | Observed result |
| --- | --- |
| Passing package | The workout build exited zero and published a revision after the independent runner passed. The build stored the package used by the runner and its result. |
| Warm-up counting defect | A disposable copy counted warm-ups as working sets. The build CLI exited 1 and published no revision. `inspect` retained the runner's diagnostic for `2026-11-30`, where the browser was expected to show `2` and showed `3` before restart. |
| Failed launcher | A disposable copy exited 23 from `start` and wrote `fixture startup error`. The build CLI exited 1 and published no revision. `inspect` retained the runner's readiness expectation, the observed launcher exit code, and the launcher output. |
| Deployment after candidate removal | The test deleted the original candidate copy and deployed the stored revision by ID. The CLI reported readiness. The browser showed empty history and 0 working sets for the week of `2026-11-30`, which the runner had populated during verification. |
| Same-app redeployment | The test logged an overhead press set through the live form for `2026-12-04`, with 7 working reps at 52.5 lb. After SIGTERM and redeployment of the same revision, history contained exactly that row and both the browser and MCP reported 1 working set. |
| Second app | With the first app still running, the same revision started under a second app ID. Its history for that week was empty and both the browser and MCP reported 0. The first app retained its one row and total. |
| Engine regressions | A malformed spec returned strict validation diagnostics before candidate access or build creation. Inspection preserved the submitted bytes after the caller edited the input file. Checks also covered changes to the verified snapshot, rejection of an unknown revision or failed build at deployment, and shutdown after startup failure or timeout. |
| Strict OpenSpec validation | The `app-build` and `workout-tracking` specs and the `establish-reference-package` and `prove-package-lifecycle` changes all validated and exited zero. |

A separate run of the README CLI examples built a separate revision with the same package digest. The build returned `passed`, the runner exit code 0 and four `PASS` lines, and empty runner stderr. Inspection returned identical metadata and byte-for-byte identical spec output. Port 8090 was occupied, so deployment used free loopback port 51184. The CLI returned `ready` for `workout-demo`, `/healthz` returned HTTP 200 with `{"status":"ok"}`, and SIGTERM exited zero, released the port, and cleared the app's `.running` guard. [CLI examples](../../../README.md#build-and-deploy-a-tested-revision)

Linux ARM64, Linux x86-64, and macOS x86-64 were untested. Recovery after a forced kill of the deployment controller was also untested.
