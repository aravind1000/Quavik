# Incident Labs — version 2

Edition 2 uses the Quavik Java package and matching permitted source paths. The incident behavior and acceptance criteria are unchanged. The original version-1 manifests and archives remain under each lab's `versions/1` directory for historical attempts; current archives are also retained under `versions/2`. Packaging refuses to replace a different archive or manifest under an existing version.

Five original Spring Boot 4.1.2 / Java 21 applications contain deliberately broken starter code, maintained reference code, synthetic fixtures, deterministic acceptance checks and follow-up constraints. H2 is explicitly pinned to 2.3.232 to match the main application's tested compatibility choice. No real traffic, employer incident evidence, payment calls or personal customer information is used.

| Incident | Intended failure | Follow-up constraint |
|---|---|---|
| The Last Seat | Controlled two-request race returns two winners | Two independent JVM subprocesses share a loopback-only H2 TCP fixture |
| The Slow Catalogue | Twenty products issue 21 SELECT calls | Optional categories must retain uncategorized products |
| The Half-Finished Order | Self-invoked transaction helper leaves partial rows | A later failure cannot undo an earlier successful checkout |
| The Stale Profile | Warm cached name survives a rename | Identical profile IDs in two tenants must stay separate |
| The Retry Spiral | Nested policies make nine local-stub calls | Decline is terminal; two transient failures recover on call three |

Generate or verify only the trusted authored code:

```powershell
node labs/build-labs.mjs
node labs/verify.mjs
```

The verification script uses the backend's downloaded Maven 3.9.11 distribution and local dependency repository, or `$env:MAVEN_HOME`. It records exact commands, process results and Surefire counts in `.verification/results.json`. A successful baseline check means JUnit reached the intended domain assertion and failed it; compilation failure or an environment error does not qualify. A successful reference means all of that project's current acceptance and follow-up tests passed.

Run only a changed incident with `node labs/verify.mjs --lab=the-last-seat`. Its result replaces only that incident's prior entries; unchanged incident evidence retains its original timestamp and is listed separately in the report.

Multiple selections are supported, for example `node labs/verify.mjs --lab=the-half-finished-order --lab=the-stale-profile`. Run `node labs/verify-approaches.mjs` to test the two complete reviewed alternatives separately. That command copies trusted reference projects into isolated `.verification` directories, replaces only the permitted service source, verifies evaluator/test hashes are identical, and runs the same immutable tests. Its six passing cases are reported separately from the 15 main reference cases in `.verification/approach-results.json`.

The protected reference downloads for The Half-Finished Order and The Stale Profile include `approaches/transaction-template/OrderService.java` and `approaches/cache-put/ProfileService.java`, respectively. They remain outside Maven `src` until deliberately copied into a separate practice project. Starter downloads contain neither alternative. The transaction contract checks rollback and commit with a real manager and no ambient test transaction; it does not require an AOP proxy. The cache contract proves warm hits, fresh renamed data, one or two total loads, and a repeated fresh hit; eviction and write-through are both valid.

All ten POMs share the same dependency declarations. `dependency-lock.json` records that resolved graph; the audit checks every POM agrees before using it. After dependency changes, regenerate and audit from the repository root:

```powershell
mvn -f labs/the-slow-catalogue/reference/pom.xml dependency:tree -DoutputType=json "-DoutputFile=$PWD/labs/dependency-lock.json"
node labs/audit-dependencies.mjs
```

The audit compares against the current main application's resolved lock and completed advisory report, then queries OSV for additional lab coordinates. It includes test dependencies and reports unavailable checks as failures. It does not scan OS/JVM/container binaries. The current graph has 84 coordinates: 82 covered by the main graph and two additional Spring cache modules checked with zero advisory records.

Every lab shares the main application's framework graph. The Half-Finished Order and The Stale Profile use evaluator revision 4 for mechanism-neutral contracts; the other three retain revision 3. The Last Seat retains the original single-JVM tests and adds a real two-JVM regression. Two fixed Java subprocesses connect to one ephemeral H2 TCP database bound to `127.0.0.1`. The database is precreated locally; remote database creation and remote clients are not enabled. A database-backed arrival barrier forces both buggy reads before either write. Each process has a 20-second limit, the barrier has a 10-second limit, and captured output is capped at 4 KiB. Processes, connections, streams and the server are cleaned up even on test failure. The child environment is cleared except for Windows SystemRoot when needed. These trusted authored local tests demonstrate the process boundary; they do not prove PostgreSQL or multi-host deployment behavior and never execute an uploaded learner file.

For an individual project with Maven installed:

```powershell
cd labs/the-last-seat/starter
mvn test
mvn spring-boot:run
```

The local API binds `127.0.0.1:8091`, uses volatile H2 synthetic data, and is a learning application. Start one lab at a time or override `server.port`. It is not intended as a public authenticated service. Maven needs network access only to resolve the pinned authored dependency graph initially; learner jobs must use prebuilt offline evaluators instead.

Each lab's `manifest.json` lists permitted source changes. `evaluator/` is a maintained copy outside learner source paths. Local starter tests are visible for investigation and may be changed during practice, but edited tests never determine trusted acceptance. A hosted job must copy only the permitted Java source into an immutable evaluator image, replace evaluator tests/fixtures from trusted files, and use the runner security boundary. User-supplied build commands, dependencies, archives and repositories are not accepted. These local project regressions do not execute untrusted learner code.

Local uploads are `SELF_REPORTED`; hosted results can be `VERIFIED` only when the authenticated isolated worker records content version, evaluator version, immutable test outcomes and timestamp. Docker/safe worker availability is a separate infrastructure gate. H2 tests model relational behavior and Spring proxies/cache advice; they do not establish PostgreSQL deployment performance, distributed cache freshness or public sandbox security.

Run `powershell -ExecutionPolicy Bypass -File labs/package.ps1` after source changes to create the backend-downloadable, versioned `starter.zip` and `reference.zip` artifacts. Packaging excludes `target`, execution evidence, evaluator-private directories and symlinks. Reference archives are protected paid solution material for the four paid packs. Never serve the labs directory directly.
