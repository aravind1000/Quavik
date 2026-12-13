# Recurring learning memberships

Quavik now sells Plus and Max as auto-renewing 1, 6 or 12-month memberships through Razorpay Subscriptions. Free remains free. These are configurable launch experiments, not validated demand or a production-readiness claim.

| Membership | Every month | Every 6 months | Every 12 months |
| --- | ---: | ---: | ---: |
| Plus | ₹299 | ₹1,499 | ₹2,399 |
| Max | ₹499 | ₹2,499 | ₹3,999 |

The full selected-term amount is charged at each renewal. Monthly equivalents are comparisons, not installments. Longer-term savings compare against the current monthly offer multiplied by that term; no fabricated reference price or countdown is used. The annual term is highlighted as best value. Exact agreed price/version is frozen when a mandate is created. Administrator price changes affect new subscriptions, not existing mandates. The initial mandate has a disclosed ten-year maximum (120 monthly, 20 semiannual or 10 annual cycles); it is not an unlimited authorization.

Plus includes all five Incident Labs and expanded Focus Loft limits. Max adds company collections, longer focus sessions/history, and saved routines. AI credits remain separate consumable purchases. Earlier paid learning passes and one-time purchases keep their legitimate access; they are no longer sold as new learning memberships. A permanent Plus owner can subscribe to Max while preserving their Plus fallback; a permanent Max owner does not need another learning subscription. A second recurring mandate is blocked while a previous mandate or paid period can still apply. There is no immediate plan switch or automatic prorated upgrade.

## Configuration and local run

1. Use the existing root `.env.local` (never commit credentials): `QUAVIK_SUBSCRIPTIONS_ENABLED=true`, `RAZORPAY_MODE=TEST`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. Keep `RAZORPAY_LIVE_ENABLED=false` for development. No browser-prefixed variable may contain these values. The feature flag defaults to false in the example and Compose.
2. Enable Subscriptions for the merchant's Razorpay account and check supported payment methods/mandate intervals. Provider/account eligibility must be confirmed with Razorpay; merely adding API keys cannot enable a merchant product. Quavik creates immutable provider plans on explicit user subscription requests, never on startup or catalogue GETs.
3. With Java 21, run `cd backend; .\mvnw.cmd package`, then from the repository `cd frontend; npm ci; npm run build`, return to the root and run `.\run.cmd`. `frontend` and `backend` parameters remain supported. Native development reads the root `.env.local`; Compose uses its configured environment.
4. Configure the Razorpay webhook to the existing public backend path `/api/billing/webhook`, or the dedicated `/api/billing/subscriptions/webhook`. Localhost requires an owner-controlled HTTPS tunnel; this change does not create or publish one. Keep its secret server-side. Subscribe to subscription state/charge events, captured payments, processed refunds and dispute events. Existing payment-link and AI-credit events still work through the existing path.
5. Visit `/pricing`, choose a term, review the complete charge and renewal consent, and open the hosted Razorpay authorization. Return to `/subscription` and explicitly check status. Subscription creation does not use an invented automatic callback URL. A browser redirect, query parameter or signature sent by the browser never grants membership.

The actual merchant TEST authorization, capture, renewal delivery, cancellation and refund must be exercised before release. Local synthetic HTTP/HMAC fixtures do not establish bank/merchant behavior. No live charge is part of verification.

## Access, recovery and cancellation

The API stores versioned offers, mode-bound provider plans, owner subscriptions, immutable captured invoice/payment bindings, processed events and payment adjustments in V29. A valid signature authenticates an event; the server additionally fetches and binds provider state, invoice, amount/currency, billing period and captured payment. Mandate authentication alone grants nothing. Access is calculated from verified current paid intervals in UTC, so an expired period cannot remain active merely because an old event says ACTIVE. TEST and LIVE purchases remain isolated.

Only the owner can list, inspect, reconcile or cancel a subscription. Creation freezes an idempotency key/quote and reserves the account's mandate slot. Competing tabs cannot create parallel billable memberships. An unknown provider create result is retained for reconciliation rather than automatically creating a replacement. The browser keeps one nonsecret pending request per owner/mode and never silently changes its tier, term or amount.

A definitive provider rejection of the initial create request is stored as `FAILED / PROVIDER_REJECTED`. It grants nothing and is retained in history. Replaying its old request never creates a mandate. After configuration is fixed, the learner must review that owned failed record and explicitly choose a new authorization. Network failures, timeouts, rate limiting, server errors, or a failed status fetch after creation stay unconfirmed and block a replacement; they are not treated as a definitive rejection.

The management page displays saved state, the original recurring amount, verified paid-through date in the learner's timezone, billing cycle count and explicit provider reconciliation. Cancellation requires confirmation. A funded active membership stops renewal at cycle end and retains its paid period; an unstarted authorization is cancelled immediately. Cancellation is not a refund. Refunds/disputes are preserved as financial history and revoke the affected cycle according to the server's conservative reversal policy; events cannot resurrect an already reversed invoice. Later independent paid cycles and grandfathered purchases retain their own provenance.

Keep the database backup before V29. Do not edit old migrations or delete payment history. Retain webhook retries and check stuck/unknown records through the management/reconciliation path; do not manually mark them paid. Provider failures return an honest unavailable or unconfirmed state. No automatic new charge or plan replacement is authorized by a retry.

A separate single-threaded recovery worker checks at most three known mandates per sweep, with leases and a five-minute per-record cadence. Network waits do not occupy the interview timer scheduler. It fetches payment evidence for missed webhooks; it never creates a provider plan or mandate. Unconfigured providers make no recovery calls. Unknown initial creation still needs explicit same-request recovery in the management page. Disabling new subscription sales retains existing membership management and webhook processing when their provider credentials remain configured.

## Verification

Run `node --test scripts/payment-env.test.mjs`, backend JUnit/Spring tests, frontend build/lint/unit tests, then the guarded `frontend/tests/recurring-subscription.spec.ts` against its disposable QA bootstrap and synthetic Razorpay HTTP fixture. The fixture and `QUAVIK_PAYMENTS_QA` controls must never be used in production. Results and remaining merchant checks are recorded in `BUILD_STATUS.md` after execution.

Provider contracts: [Razorpay Subscriptions](https://razorpay.com/docs/payments/subscriptions/), [create a subscription](https://razorpay.com/docs/api/payments/subscriptions/create-subscription/), [create a plan](https://razorpay.com/docs/api/payments/subscriptions/create-plan/), [cancel a subscription](https://razorpay.com/docs/api/payments/subscriptions/cancel-subscription/), [webhook validation](https://razorpay.com/docs/webhooks/validate-test/). Exact account eligibility and supported payment methods depend on Razorpay configuration.
