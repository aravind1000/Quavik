# Execution subsystem

The API exposes hosted Java, SQL, and incident execution as unavailable in this build. Saving drafts, local lab downloads, explanations, plans and self-reported evidence work independently. `SAMPLES_PASSED` is never verified acceptance. SELF_REPORTED is never a verified achievement.

Run boundary tests: `cd runner; npm ci; npm test`.

This directory defines the `Runner` execution adapter contract, a **development-only** Docker Java implementation, a PostgreSQL queue protocol, source validation and immutable-manifest preparation. It does not establish a production sandbox. An unconfigured adapter throws unavailable; the Docker implementation rejects production, requires explicit opt-in and an immutable locally prebuilt image ID. There is no HTTP endpoint that invokes arbitrary commands. SQL and incident worker routes deliberately reject unsupported execution.

On a disposable developer Linux host with Docker, build the evaluator using a reviewed immutable JDK base:

```sh
docker build -f runner/Dockerfile.evaluator --build-arg JAVA_IMAGE=eclipse-temurin:21-jdk-jammy@sha256:4b1a74fbffbe6b4e7b6f0171a472478282fb463790a51edf10e465d578f22b69 -t quavik-java-evaluator:1 .
docker image inspect quavik-java-evaluator:1 --format '{{.Id}}'
node runner/prepare-evaluators.mjs
```

`EVALUATOR_IMAGE_ID` must be the `sha256:…` local ID returned above. `EVALUATOR_ROOT` points to the generated private manifests. `RUNNER_QUEUE_URL` must use a dedicated role granted access only to `execution_jobs`. Set `QUAVIK_DEV_EXECUTION=explicitly-enabled` and `NODE_ENV=development`, then run `npm start` from runner. The API intentionally does not enqueue work yet: connecting queue submission/result projection requires a separate, reviewed deployment and integration test. Do not toggle a frontend flag to bypass that boundary.

The Compose `dev-worker` profile is an opt-in **disabled operational skeleton** without a Docker socket. It fails closed until configured and does not give the web application host Docker access. A dedicated host runs the driver; production requires a different sandbox implementation. No outbound network, provider credentials, application database, or hidden tests are passed into the learner container.

Queue claiming uses one atomic `UPDATE … FOR UPDATE SKIP LOCKED`; leases are 45 seconds and heartbeats 10 seconds. Abandoned work retries after 10 seconds, at most 3 claims. Conditional completion rejects stale worker leases. API-side projection of terminal results must be transactional and idempotent before enabling hosted execution. Unit tests validate SQL guards but do not substitute for PostgreSQL concurrency tests.

See [security and remaining requirements](../docs/runner-security.md).
