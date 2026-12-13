# The Last Seat — reference, version 2

This is an original fictional Quavik scenario. All records, logs and API examples are synthetic. No real payment service, customer system or employer material is used.

Requires Java 21 and Maven 3.9+. Pinned runtime: Spring Boot 4.1.2, H2 2.3.232; evaluator lab-evaluator-3. Run `mvn test`. The maintained reference should pass: One winner and inventory zero, including two independent JVM subprocesses sharing a database.

Run the local API with `mvn spring-boot:run` at http://127.0.0.1:8091. It binds loopback only, has synthetic volatile H2 data, and is a teaching app, not a public deployment.

Permitted submission change: `src/main/java/dev/quavik/lab/BookingService.java`. Explore tests locally, but editing tests cannot establish a verified result. Hosted evaluation, when configured, replaces tests/fixtures with immutable evaluator material and never accepts learner build commands.

Local results are SELF_REPORTED. No local report creates a verified badge. This project is trusted authored teaching material; do not run arbitrary downloaded learner code on your host.

## Investigation
TKT-041: Two synthetic attendees received a reservation acknowledgement for workshop W-7 when inventory showed one seat. A single request behaves normally. Reproduce the race without relying on random load.

A small Spring Boot booking API stores workshop inventory in an H2 database for local practice. BookingService reads inventory, waits at an injectable test-only checkpoint, and updates it. Two service instances can share the same database.

## Progressive hints
1. Write down both read/decision/write sequences. Final inventory alone does not count successful reservations.
2. A synchronized method protects one object in one JVM. The follow-up launches independent JVM subprocesses over the same database; even a static JVM monitor is process-local.
3. Make the database decide: UPDATE ... SET remaining=remaining-1 WHERE id=? AND remaining>0; interpret the affected-row count.

## Follow-up
Multi-JVM constraint: two independent Java subprocesses share an ephemeral loopback-only H2 TCP database. Exactly one may reserve the last seat. multiJvmStillHasOneWinner uses a database-backed checkpoint barrier, 20-second process limits and 4 KiB output limits; static or instance JVM locks are insufficient. The two-object same-JVM check remains as an additional regression. This is local multi-JVM evidence, not PostgreSQL or multi-host deployment proof.

## Explanation checklist
Root cause; chosen fix; rejected alternative; monitoring; reflection. Preserve the first fix before the follow-up.

## Reference explanation
The read and write were not one atomic decision. The maintained fix uses a conditional database update and returns success only for one affected row. An optimistic version column with bounded retries is also valid; pessimistic row locking inside a short transaction is another approach. A JVM-local lock can solve the one-instance experiment but fails the multi-instance follow-up. The regressions release callers together at controlled checkpoints and count winners as well as stored inventory. The follow-up also launches two independent JVM subprocesses over one loopback-only H2 TCP fixture; a database-backed arrival barrier forces the dangerous interleaving across processes. Static and instance JVM locks cannot coordinate those processes. The fixture uses H2; production PostgreSQL isolation and deployment topology still need their own integration checks.
