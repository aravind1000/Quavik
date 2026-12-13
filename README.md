## Gemini Interview Studio (current implementation)

The default Interview route is the private Gemini meeting room. Earlier guided interviews are retired; `/interview?legacy=1` explains how to export retained historical data. There is no OpenAI runtime fallback.

1. Put a Google AI Studio server key in the existing root `.env.local`: `GEMINI_API_KEY=your-server-key`. Never use a `VITE_` prefix. Defaults are `GEMINI_INTERVIEW_TEXT_MODEL=gemini-4-hydrogen`, `GEMINI_INTERVIEW_LIVE_MODEL=gemini-3.8-live`, `GEMINI_INTERVIEW_VOICE=Kore`; select models actually available to your Google project. Live account access and actual device behavior still require verification before release. The old OpenAI key is ignored by interview startup.
2. Build with Java 21: `cd backend`, `.\mvnw.cmd package`; then `cd ..\frontend`, `npm ci`, `npm run build`; return to the repository and run `.\run.cmd`. Use `.\run.cmd frontend` or `.\run.cmd backend` to start one side. Native startup loads server settings from `.env.local` before `.env`.
3. Open http://127.0.0.1:5173/interview, sign in and verify the account. Get Credits offers the one-time verified-account welcome allowance; choose setup/profile review, device check, then explicitly authorize the quoted round maximum. Normal conversational answers use microphone PCM over the authenticated server relay, not browser Web Speech recognition.
4. Configure the existing Razorpay TEST keys and raw-webhook secret for credit-pack checkout. Required event families include captured/failed payments, payment links, processed refunds and payment disputes. A browser redirect never grants credits. Credit packs seeded in this release are labelled test configuration; live merchant eligibility, webhook delivery and a real test payment remain owner configuration/verification steps. No live charges are authorized by this build.
5. HTTPS is required outside loopback. The reverse proxy forwards WebSocket upgrades and gives only the resume-upload route a 3 MiB request limit. Compose persists private resume assets in the `interview-files` volume; back it up together with PostgreSQL. Migrations 25-27 are additive; take a database backup before upgrading an existing installation.

Billing is one credit per active minute, settled as exact integer active seconds/60 without per-heartbeat rounding. Quoted holds cover evaluation/report work; explicit pause, detected disconnect and provider failure downtime are unbilled. Paid credits do not expire by default. Recurring allowances use an eligible earlier incident/company pass and UTC periods; new Plus/Max plans do not include recurring AI credits. These AI allowance rules are separate from recurring learning memberships. Originals expire after 30 days, completed/recoverable interview content after 90 days, and approved profiles remain until explicitly deleted. Financial audit records are retained separately.

Missing Gemini keys or safe execution infrastructure produce unavailable states. Local browser JavaScript/Python/TypeScript/SQL practice output is always unverified; hosted trusted code/SQL evaluation remains unconfigured. No raw microphone/camera recording is stored by default. Provider data handling depends on the configured Google account terms and must be reviewed before public use.

See [implementation, state machine, API, setup and manual checks](docs/interview-studio.md). Verification evidence distinguishes real SDK HTTP loopback tests, synthetic media/browser checks, real PostgreSQL checks and externally unverified provider/payment flows.

# Quavik

Practise code. Think like an engineer.

One modular learning application connects original DSA/SQL/aptitude preparation to fictional Java/backend incident investigations. It includes a study planner, private notes and collections, embedded code editors, Gemini Interview Studio, Focus Loft, moderated community contributions, support, rewards and administrator workbenches.

Learning memberships now renew every 1, 6 or 12 months. Plus costs ₹299/₹1,499/₹2,399 per selected term; Max costs ₹499/₹2,499/₹3,999. Full-term charges, automatic renewal and genuine monthly comparisons appear on `/pricing`; manage cancellation and paid-through access at `/subscription`. Previous one-time purchases keep their access. Plus includes all five Incident Labs; Max also includes company collections and up to six focus routines. Focus limits remain 3/12/24 starts per local day, 50/90/120 minutes per session and 7/30/90-day history. AI credits are separate. Prices are configurable experiments. See [Razorpay recurring setup and policies](docs/subscriptions.md).

Visit `/pricing` and `/focus`. The sidebar groups learning paths, practice, habits, community and rewards. Portfolio/share, revision, bug tracker and the standalone code workspace have been retired; historical private records remain in Settings → data export. Embedded editor Save still works. V28 is additive and snapshots starting timer limits so an existing session survives a later plan downgrade.

**This is an implemented local-development product, not a production-readiness claim.** Hosted learner-code verification and SQL execution remain unavailable without dedicated isolated infrastructure. Missing payment/mail credentials return honest unavailable states. Local reports are SELF_REPORTED. See [BUILD_STATUS.md](BUILD_STATUS.md) and [verification evidence](docs/verification.md) for exact completion and limits.

The blue/black reference-oriented interface and bounded feature coverage are documented in [reference-parity.md](docs/reference-parity.md). Exact private-flow/pixel parity and the reference platform's entire commercial curriculum are not established. No paid reference materials, community stories, reward counts or hiring claims are copied.

## Native development (Windows)

Requirements: Java **21** (both `java` and `JAVA_HOME`), Node **24**, npm, internet for initial dependencies. Docker is optional for native development; the explicitly labeled `native-dev` profile uses a persistent H2 database under backend/data and Flyway migrations. PostgreSQL is the deployment database.

```powershell
# If your JAVA_HOME still points to an older installation, select your JDK 21 path.
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.10'
cd backend
.\mvnw.cmd package
cd ..\frontend
npm ci
npm run build
cd ..
node scripts/dev.mjs
```

Open http://127.0.0.1:5173. Vite proxies `/api` to localhost:8080 so browser sessions stay on one origin. The native backend readiness endpoint is http://127.0.0.1:8080/actuator/health/readiness. Start the API and frontend separately if preferred:

```powershell
# Terminal 1, backend/
.\mvnw.cmd spring-boot:run '-Dspring-boot.run.profiles=native-dev'
# Terminal 2, frontend/
npm run dev -- --host 127.0.0.1
```

With both processes running, `node scripts/health.mjs` checks the UI, proxy, aggregate health/readiness, public configuration, catalogue and OpenAPI. It records the actual responses in `docs/reports/health.json` and exits nonzero on a failed check.

Do not open the UI with `file://`. Browser localStorage stores theme preference only, never login credentials. Auth uses HttpOnly session cookies, CSRF headers and server-side ownership predicates.

## Development accounts and mail

Known demo accounts are created **only** in development profiles:

| Role | Email | Password |
| --- | --- | --- |
| Learner | learner@quavik.local | LearnQuavik!2026 |
| Admin | admin@quavik.local | AdminQuavik!2026 |

These passwords apply to freshly seeded development databases. Existing accounts keep their current passwords; the rename preserves account IDs and changes reserved development email addresses to `@quavik.local`.

New learners register through the UI, verify the link from the development local mail adapter, then sign in. Development registration shows a local verification link so a new account can verify before it has an authenticated mailbox. The authenticated local inbox is `/dev/mail`; an admin may inspect all development messages. Production requires SMTP and explicit admin bootstrap, has no known seeded passwords and must not expose the development inbox.

## Content, tests and local labs

```powershell
node content/validate.mjs
node content/validate-aptitude.mjs
cd runner
npm ci
npm test
cd ..\frontend
npm run typecheck
npm test
npm run build
# With native API+Vite running:
npm run e2e
```

The catalogue seeds idempotently on API startup. With the API running, `node scripts/import-content.mjs` performs an explicit authenticated, CSRF-protected import and signs out. Local development uses the documented demo administrator; remote use requires HTTPS and private `QUAVIK_ADMIN_EMAIL` / `QUAVIK_ADMIN_PASSWORD` environment variables. Reimporting an existing ID/version creates no duplicate rows. Five incident starter/reference projects and immutable evaluator tests live under `labs/`; run the maintainer regression command in labs/README.md to prove intended baseline failures and reference passes. These commands execute only original trusted project sources. They do not verify uploaded learner code.

The API deliberately returns hosted evaluation unavailable. Java submissions cannot receive fictional acceptance; samples do not count as mastery. SQL task/schema/local-practice content is usable while a disposable sandbox evaluator remains a documented deployment requirement. See [runner/README.md](runner/README.md).

## Compose, configuration and deployment

Copy `.env.example` to `.env`, set a random development database password, then `docker compose up --build -d` and open http://localhost:8088. Docker is not available in the current build environment; container startup must be verified on a Docker-capable host. Compose runs a private PostgreSQL database, API and same-origin web proxy. The optional worker profile is disabled by default and does not mount a Docker socket into the app.

The product name/tagline and membership offers are configurable. Learning memberships use Razorpay Subscriptions; consumable AI credit packs retain Payment Links. Earlier pass purchases remain historical access evidence. Prices come from versioned server offers, never the browser. Test mode is the default; live mode requires explicit production configuration. No live charges, service purchases or public deployments have been performed. The name/domain/trademark availability is unverified.

## Razorpay setup

1. Create or sign in to your [Razorpay Dashboard](https://dashboard.razorpay.com/), select **Test mode**, then generate keys under **Account & Settings → API Keys**. Keep the Key ID and Key Secret on the server. [Official key instructions](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/).
2. For native `run.cmd` development, create a private `.env.local` in this repository root with the values below. For Compose use the private `.env` referenced by `compose.yml`; in production use your deployment secret store. Do not add payment secrets to `VITE_*` variables.

   ```dotenv
   RAZORPAY_MODE=TEST
   RAZORPAY_KEY_ID=rzp_test_replace_with_your_key_id
   RAZORPAY_KEY_SECRET=replace_with_your_key_secret
   RAZORPAY_WEBHOOK_SECRET=replace_with_a_separate_random_webhook_secret
   RAZORPAY_LIVE_ENABLED=false
   QUAVIK_SUBSCRIPTIONS_ENABLED=true
   PUBLIC_URL=http://127.0.0.1:5173
   COOKIE_SECURE=false
   ```

   The native launcher reads process variables first, then `.env.local`, then `.env`. An explicitly empty process value prevents file fallback. Direct `java`/Maven starts require exporting these environment variables yourself. No frontend or practice process receives payment credentials.
3. In Razorpay's **Test-mode Webhooks** settings, add `https://YOUR-PUBLIC-HOST/api/billing/webhook`. This URL must route to the **same backend and database used for checkout**. For local testing, use a currently permitted tunnel to this running application; alternatively run the whole flow on your HTTPS staging deployment. Set `PUBLIC_URL` to that public browser origin, restart, and open the UI through it. Use `COOKIE_SECURE=true` with HTTPS. Use the same **separate webhook secret** as `RAZORPAY_WEBHOOK_SECRET`; subscribe to the required subscription/charge state events, `payment_link.paid`, `payment.captured`, `refund.processed` and payment dispute events. The payment-link return page `/billing/return` is set automatically for AI credit orders; subscription authorization returns are reviewed at `/subscription`. Neither page is a webhook endpoint. Localhost cannot receive provider webhooks directly, and Razorpay blocks several common tunnel domains. [Webhook setup and validation](https://razorpay.com/docs/webhooks/validate-test/).
4. In **Admin Studio → Pack & pricing → Plan pricing**, edit the six Plus/Max term prices in INR. The server checks the version and audits the change. Existing mandates retain their agreed amount. New learning sales no longer use the old one-time products or upgrade; existing orders and earlier USD purchases are preserved.
5. Enable Subscriptions in your Razorpay account, build the backend after source changes (`cd backend; .\mvnw.cmd package`), then run `run.cmd both` from the root and open `/pricing`. Sign in, select a 1/6/12-month offer and review its full-term renewal charge. The browser opens hosted Razorpay authorization. Return to `/subscription` for private status and cancellation. **Only server-fetched matching captured billing-period evidence grants access.** Authorization or a browser return does not. See [subscription setup](docs/subscriptions.md) for required subscription events and recovery; `/billing/return` retains previous payments and AI credit orders.
6. Before release, complete a genuine **Razorpay Test-mode** purchase with your account, check entitlement access, replay its webhook, and issue a test refund in Razorpay Dashboard. A processed partial or full refund revokes that order's contribution; another eligible paid order can retain access. Exercise abandoned checkout, delayed webhooks and **Check payment status** recovery. Local HTTP fixtures verify application behavior but do not prove your merchant account or Razorpay delivery works.
7. For live operation, complete Razorpay account/website activation and payment-method approval. On the production deployment only, set `RAZORPAY_MODE=LIVE`, live API keys, the separately configured **Live-mode webhook secret**, `RAZORPAY_LIVE_ENABLED=true`, an HTTPS `PUBLIC_URL`, and `COOKIE_SECURE=true`; use the `prod` profile. Configure the same webhook events in **Live mode**. Development profiles cannot enable live checkout. Test orders never become live purchase evidence or live paid access. [Test and live modes](https://razorpay.com/docs/payments/dashboard/test-live-modes/).

The application does not send payment-link emails/SMS/reminders. Refunds are initiated by the owner in Razorpay Dashboard; the signed refund event updates Quavik. Payment Link creation, retry recovery, webhook processing and order status never grant Quavik Coins or redeem Goodies.

Read [backend operation](docs/backend.md), [frontend maintenance](docs/frontend.md), [architecture](docs/architecture.md), [runner security](docs/runner-security.md), [deployment/backups](docs/deployment.md), [content authoring](docs/content-authoring.md), and the [acceptance ledger](BUILD_STATUS.md).
