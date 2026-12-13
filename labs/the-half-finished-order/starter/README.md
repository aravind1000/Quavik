# The Half-Finished Order — starter, version 2

This is an original fictional Quavik scenario. All records, logs and API examples are synthetic. No real payment service, customer system or employer material is used.

Requires Java 21 and Maven 3.9+. Pinned runtime: Spring Boot 4.1.2, H2 2.3.232; evaluator lab-evaluator-4. Run `mvn test`. The baseline is intended to compile, run and fail these domain assertions: After a forced failure, expected zero orders/reservations but baseline retains one of each.

Run the local API with `mvn spring-boot:run` at http://127.0.0.1:8091. It binds loopback only, has synthetic volatile H2 data, and is a teaching app, not a public deployment.

Permitted submission change: `src/main/java/dev/quavik/lab/OrderService.java`. Explore tests locally, but editing tests cannot establish a verified result. Hosted evaluation, when configured, replaces tests/fixtures with immutable evaluator material and never accepts learner build commands.

Local results are SELF_REPORTED. No local report creates a verified badge. This project is trusted authored teaching material; do not run arbitrary downloaded learner code on your host.

## Investigation
TKT-063: Checkout for synthetic SKU 42 throws an out-of-stock exception, but the admin list still shows an order and reservation. The helper is annotated transactional; explain why that did not cover the whole operation.

OrderService is a real Spring bean with JdbcTemplate and Spring transaction advice. checkout writes an order then self-invokes a transactional helper. The helper writes a reservation and raises a controlled failure. Tests call the injected bean without a test-level transaction.

## Progressive hints
1. An exception alone does not prove rollback. Inspect both tables after the service call finishes.
2. In the standard Spring proxy mode, a call through this does not enter the proxy again.
3. Put the transaction on the externally invoked checkout boundary, or move the full unit of work to a separate transactional collaborator.

## Follow-up
Transaction isolation between operations: perform a successful checkout, then a failed one. The earlier committed order must remain while the failed order adds no rows. The follow-up regression is laterFailureDoesNotUndoEarlierSuccess.

## Explanation checklist
Root cause; chosen fix; rejected alternative; monitoring; reflection. Preserve the first fix before the follow-up.
