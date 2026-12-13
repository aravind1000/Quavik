# Runner security and threat model

## Trust boundaries

Learner code, patches, SQL and uploaded reports are hostile inputs. The Spring API stores bounded source as private data; it never executes it, shells out, clones repositories, accepts user build commands or mounts a Docker socket. The separate worker owns immutable evaluators. Application secrets, production database access, user notes, paid solutions, cloud credentials and mail/payment tokens never enter job containers. Hidden inputs/expected outputs stay in the worker, outside learner-controlled paths. A small immutable Java launcher calls `Solution.solve(String)` with one input per process; tests do not execute inside the same JVM as a trusted grading process.

## What is implemented

- Source allowlist: one regular `Solution.java`, 32 KiB per file, no null bytes, traversal, symlinks, archives, repository URLs or unsupported files. Stable slug/version validation precedes evaluator path construction.
- A development driver invokes Docker with an argument array, no shell interpolation. Java 21 compilation disables annotation processing and arbitrary dependency resolution. Compilation and execution use a pinned local image ID; no runtime network downloads.
- Containers: non-root UID 10001, network `none`, read-only root, dropped capabilities, no-new-privileges, 0.5 CPU, 256 MiB memory/no swap expansion, 64 PIDs, 64 file descriptors, 64 MiB `/tmp`. Runtime source/classes mount is read-only. Compilation workspace is disposable; use a quota-backed worker temp filesystem before operational use.
- Limits: 15-second compilation, 2.5-second process wall time per test, maximum 100 tests, 16 KiB combined output. Output and compiler diagnostics are not reflected as raw hidden evaluator material. Timeout cleanup explicitly removes containers as well as terminating the Docker client. Workspace cleanup runs in `finally`.
- PostgreSQL jobs are leased, conditionally heartbeated and conditionally finished. Three claims maximum; abandoned jobs recover. Concurrency is one job per worker process. Bound fleet size and queue size before enablement.
- Unsupported hosted SQL/incident evaluation fails closed. SQL preflight is only defense in depth, not a sandbox.

## What remains blocked

Docker is absent in the build environment. No learner Java/SQL/lab submission was run through this driver. The web API deliberately reports `executionAvailable=false`, returns unavailable for hosted evaluation, and cannot create verified achievements from uploaded reports. DSA authored reference compilation and lab authored regressions are separate maintainer checks, not learner verification.

Public hostile-code execution must use a reviewed extra isolation boundary, such as gVisor `runsc` or microVMs, on dedicated infrastructure. Docker alone shares the host kernel and is insufficient. This development driver refuses `NODE_ENV=production` and any `prod` Spring profile; there is no override. A production worker adapter, network policy validation, quota-backed scratch, infrastructure failure drills, PostgreSQL real concurrency tests, result projection, queue admission quotas and sandbox escape testing remain required. Do not advertise verified hosted execution until those pass.

For SQL, provision a per-job disposable database in the same isolated sandbox as the query process. Load trusted synthetic fixtures with an owner connection, then run only validated SELECT using a different read-only role, connection limits, statement timeout, temp/file/network restrictions, no extensions, fixed search path, and no link to the application network/database. Apply exact ordering/duplicate semantics from each exercise. Destroy the job database/container on every outcome. **No SQL fallback against the application database exists.**

Incident services must be per-job, private and have no host/internet/metadata route. Allow only stated source files; never accept learner tests or build files as the evaluator. Lab verified reports must retain content/evaluator/runner version, each test outcome and UTC time. SELF_REPORTED local uploads remain distinct forever.

## Retention and operations

Job scratch is removed immediately after completion; orphaned `lr-*` containers/workspaces require a supervised startup sweeper on a dedicated worker host before enablement. Never perform broad cleanup on a shared host. Keep raw source/results private, set a 30-day default execution artifact retention policy with user export/delete controls before enabling hosted execution, and retain only aggregate usage after deletion. The current API retains saved drafts/attempt metadata until an explicit account data-retention feature is implemented; no background claim of automatic deletion is made.

Routine worker logs contain job ID and state only. Do not log raw source, hidden inputs, expected values, tokens or payment payloads. Reviewer-approved production logs must be redacted, bounded and rotated.

## Official references checked during build

- [Docker resource constraints](https://docs.docker.com/engine/containers/resource_constraints/) explains limits are opt-in.
- [gVisor documentation](https://gvisor.dev/docs/) describes its userspace kernel and `runsc` boundary.
- [PostgreSQL SELECT locking](https://www.postgresql.org/docs/17/sql-select.html) documents SKIP LOCKED queue semantics.

These references inform the design; they do not prove this deployment secure.
