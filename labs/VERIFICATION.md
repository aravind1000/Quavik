# Authored incident regression evidence

Executed locally on 2026-11-04 with Java 21.0.10, Maven 3.9.11, Spring Boot 4.1.2 and explicitly pinned H2 2.3.232. The final command was:

```powershell
node labs/verify.mjs --lab=the-half-finished-order --lab=the-stale-profile
node labs/verify-approaches.mjs
```

Both commands exited **0**. The first reran the two affected starter/reference pairs after the grading fairness repair. The Last Seat, The Slow Catalogue and The Retry Spiral retain their preceding Boot 4 run timestamps and evaluator revision 3; the two repaired evaluators are revision 4. Their business sources remain unchanged. The revised tests retain the domain assertions and accept both valid transaction/cache mechanisms. Baselines intentionally exit Maven with failure; the harness still requires intended domain assertion failures, zero errors and zero skipped tests.

| Incident | Starter tests | Intended assertion failures | Reference tests passed | Executable follow-up |
|---|---:|---:|---:|---|
| The Last Seat | 4 | 3 | 4 | Two genuinely independent JVM subprocesses, loopback-only shared H2 TCP fixture |
| The Slow Catalogue | 2 | 2 | 2 | Uncategorised product retained within query budget |
| The Half-Finished Order | 3 | 2 | 3 | Later rollback preserves an earlier committed order |
| The Stale Profile | 3 | 2 | 3 | Tenant/profile identity collision remains isolated |
| The Retry Spiral | 3 | 2 | 3 | Terminal decline once; transient recovery within three calls |

Current reference total: **15 passing tests**, zero errors/skips. Current baseline total: **15 executed tests**, eleven intended assertion failures, zero errors/skips. Specifically: two winners instead of one in three controlled concurrency checks; 21 catalogue queries instead of at most two; surviving order rows after failure; stale cached name/tenant collision; nine retry calls and repeated decline.

The complete `TransactionTemplate` and `CachePut` alternatives each passed the same three immutable evaluator tests: **6 additional alternate cases**, zero failures/errors/skips. These are separate from the 15 main reference cases. The verifier copied each trusted reference project into a fresh isolated directory and proved that exactly one permitted service file changed; evaluator source SHA256 was identical before and after execution. `docs/reports/lab-approaches.json` records those hashes, paths, versions, commands and outcomes. Alternatives ship only inside protected reference downloads under `approaches/`, outside Maven `src`.

The Last Seat `multiJvmStillHasOneWinner` launches two fixed Java 21 processes with distinct OS process IDs and a shared, precreated synthetic H2 in-memory database exposed only on an ephemeral loopback TCP port. A database-backed checkpoint barrier forces both buggy reads before writes; the reference's conditional SQL update admits one winner. This catches static JVM-local synchronization as well as instance locks. Each child is bounded to 20 seconds and 4 KiB output; the checkpoint is bounded to 10 seconds. Cleanup closes both processes, streams, executor and H2 server on every outcome. The Last Seat retains evaluator revision `lab-evaluator-3`; learner content remains version 1, and the permitted service file is unchanged.

The full logs, XML reports, exact Maven arguments and versioned result summary are generated under `labs/.verification/`; build output is not committed. Individual Surefire reports are also under each project's `target/surefire-reports/`. The maintained evaluator source is outside learner source at each incident's `evaluator/` directory. Tests copied into the local downloads are visible practice tests and remain self-reported when run by a learner.

Additional content authoring command:

```powershell
node content/seed.mjs
node content/validate.mjs
```

Result: schema/count/ID/prerequisite DAG/roadmap checks passed for 45 items; **121 Java cases** passed across 20 compiled original references; **29 SQL fixture checks** passed across eight original SQL references in disposable H2 PostgreSQL-mode databases. SQL fixtures include empty data, cancelled orders, equal paid amounts, grouping boundaries, timestamp ties and tied salary bands.

The final full content validator ran against exactly **H2 2.3.232**, resolved from the current `backend/dependency-lock.txt`: the same 45 structural checks, 121 Java cases and 29 SQL fixture cases passed. The resolver never chooses an arbitrary cached H2 JAR. A missing explicit runtime was separately checked to report `BLOCKED` with exit code 2; full validation cannot silently pass without SQL runtime checks. Application and labs now share Boot 4.1.2 and the tested H2 compatibility pin.

The shared lab dependency graph contains 84 public Maven coordinates, including test dependencies. 82 match the already audited zero-advisory main graph; the two additional Spring cache coordinates were queried through OSV with complete pagination and zero advisory records. `labs/dependency-lock.json` records the graph; `docs/reports/lab-maven-osv-audit.json` records audit scope and timestamp. This coordinate check does not scan OS/JVM/container binaries.

Packaging command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File labs/package.ps1
```

Result: ten ZIP artifacts created, excluding `target/` and private evaluator directories. Backend download authorization determines access to starters and protected references.

These results establish trusted authored local regression behavior, including independent JVMs on one local host. They are **not** learner VERIFIED reports, public hostile-code sandbox validation, PostgreSQL behavior/performance proof, live payment-provider proof or multi-host/distributed-cache validation. Docker and a safe isolated execution worker were unavailable, so hosted Java/SQL/lab acceptance remains unavailable rather than passing.
