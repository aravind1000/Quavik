# The Retry Spiral — reference, version 2

This is an original fictional Quavik scenario. All records, logs and API examples are synthetic. No real payment service, customer system or employer material is used.

Requires Java 21 and Maven 3.9+. Pinned runtime: Spring Boot 4.1.2, H2 2.3.232; evaluator lab-evaluator-3. Run `mvn test`. The maintained reference should pass: At most three calls for temporary failure; decline once; eventual success on third scripted call.

Run the local API with `mvn spring-boot:run` at http://127.0.0.1:8091. It binds loopback only, has synthetic volatile H2 data, and is a teaching app, not a public deployment.

Permitted submission change: `src/main/java/dev/quavik/lab/PaymentService.java`. Explore tests locally, but editing tests cannot establish a verified result. Hosted evaluation, when configured, replaces tests/fixtures with immutable evaluator material and never accepts learner build commands.

Local results are SELF_REPORTED. No local report creates a verified badge. This project is trusted authored teaching material; do not run arbitrary downloaded learner code on your host.

## Investigation
TKT-085: A synthetic charge operation configured for three attempts calls the local partner stub nine times during permanent unavailability. A decline is also retried unnecessarily. No real payment service is involved.

PaymentService has an outer three-attempt loop and PartnerClient has another three-attempt loop. The partner is an in-process scripted stub with exact counters and request IDs, so the regression has no network traffic or sleeps.

## Progressive hints
1. A retry budget counts the first call as an attempt. Write the nested loops as a multiplication.
2. Choose one owner. The client provides sendOnce so the service can enforce a single budget.
3. Catch only TemporaryUnavailable. A Declined exception is terminal and should propagate after one call.

## Follow-up
Permanent-failure classification: a declined operation must be attempted once, while two temporary failures followed by success use exactly three calls with the same request ID. Regressions are declineIsNotRetried and transientFailureCanRecoverWithinBudget.

## Explanation checklist
Root cause; chosen fix; rejected alternative; monitoring; reflection. Preserve the first fix before the follow-up.

## Reference explanation
The service and client each allowed three attempts, creating nine calls when every attempt failed. The reference makes PaymentService the owner and calls PartnerClient.sendOnce at most three times. It retries only TemporaryUnavailable and reuses the same request ID. A client-owned policy with no service retry is also valid if classification and budget are explicit. The follow-up verifies a decline receives one call, and a transient script verifies eventual success within the budget. Production backoff, jitter, deadline propagation and remote idempotency need separate provider-specific tests. This lab deliberately never reaches a payment service.
