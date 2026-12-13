## Recurring membership update

Apply additive V29 after a database backup. Enable `QUAVIK_SUBSCRIPTIONS_ENABLED=true` only with a Razorpay Subscriptions-enabled account and configured server credentials/webhook. It defaults to false. Existing `/api/billing/webhook` also dispatches signed subscription events; `/api/billing/subscriptions/webhook` is the dedicated alternative. Configure subscription/charge state, payment capture, processed refunds and disputes. Existing mandates keep their frozen offer price. GET/startup never creates a provider mandate. Verify merchant TEST authorization, renewal, cancellation and refund delivery before release; synthetic fixtures establish application behavior only. See [subscriptions](subscriptions.md).

## Interview Studio rollout requirements - 2026-11-14

Interview setup, storage and billing stay in the existing application. Apply V25-V27 through Flyway after a tested backup, using a single migrator. Configure server-only GEMINI_API_KEY and accessible text/Live model IDs; absence is a visible unavailable state. The reverse proxy has a dedicated WebSocket upgrade route and a bounded resume-upload envelope. The API container uses a private interview-files volume; back it up alongside the database. No raw audio/video is stored by default. Validate actual Gemini audio/reconnect and Razorpay TEST capture/webhook/refund delivery, parser isolation, TLS and backup restoration before public launch. See [Interview Studio operations](interview-studio.md). Local fixture/build success is not deployment proof.

# Deployment and operations

## Development Compose

Install Docker Engine/Desktop with Compose v2. Copy `.env.example` to `.env`, replace the development database password, then run from repository root:

```sh
docker compose up --build -d
docker compose logs -f api
```

Open http://localhost:8088. PostgreSQL is private on an internal network; it has no published host port. Flyway migrates before startup and versioned seed import runs idempotently. `docker compose down` keeps database data. `docker compose down -v` permanently deletes the development database; only do this for disposable data.

This Compose uses the explicit development profile, known demo accounts and HTTP cookie settings. It is not a production deployment. The optional worker profile is a disabled skeleton, documented in runner/README.md. Docker was not installed in the build environment, so Compose/image startup remains to be verified on a capable host.

Image manifest digests were resolved directly from Docker's official registry on 2026-11-04, rather than invented. Review/update them with a dependency/security process. Maven resolves Java dependencies through its pinned Spring BOM; npm lockfiles pin frontend/worker dependency graphs. Generate SBOMs and scan OS/JVM/npm dependencies before exposure.

## Production assumptions

Deploy the web and API containers behind one HTTPS origin. Terminate TLS at a trusted reverse proxy, forward only trusted proxy headers, and set `PUBLIC_URL` to the HTTPS origin and `COOKIE_SECURE=true`. Do not expose the API/actuator directly to the internet. Nginx serves SPA routes, proxies `/api/`, caps bodies at 512 KiB and applies CSP/security headers. Configure readiness through the private `/actuator/health/readiness` endpoint. Check CSP with bundled Monaco workers before deploy.

Use `docker compose -p quavik-prod -f compose.yml -f infra/compose.production.yml` as an initial production-oriented override with a separate fresh production database/volume. It selects `prod` and secure cookies; configure HTTPS at the ingress before accessing it. Reusing a development database is rejected if reserved demo accounts are present. The API receives optional mail/payment/product settings from the private `.env` file in local Compose; use deployment secrets in production. Bootstrap the first admin with `ADMIN_BOOTSTRAP_EMAIL` and an explicit randomly generated password, then remove bootstrap configuration. Configure PostgreSQL, SMTP, public URL and secure cookies through secrets. Restrict DB access to separate migration/runtime roles and narrow queue grants if later enabled. Keep hosted execution unavailable until the runner security requirements are fulfilled.

Configure trusted outbound SMTP with TLS/auth and test delivery, reset token expiry and single use. Development mail is stored in the account-scoped local inbox and must never be enabled in production. Payments use Razorpay hosted Standard Payment Links; see the root README for exact environment and webhook setup. Test mode is the default. Live checkout requires matching live keys, an independently configured live webhook, `RAZORPAY_LIVE_ENABLED=true`, HTTPS and the production profile. Merchant activation and explicit live configuration remain the owner's responsibility. The provisional USD 19 is a configurable pricing experiment, not validated demand; no automatic currency conversion is performed. Optional AI is not required by core flows.

The Razorpay adapter treats **any processed positive refund, including a partial refund**, as revoking that order's pack contribution. A learner retains access if another eligible non-refunded PAID order still grants the same pack. Refund and payment transitions are serialized per account, event IDs are deduplicated and authoritative provider state is re-fetched to handle late/out-of-order delivery. A browser return URL never grants access. Configure the server product price in a merchant-enabled currency; test purchase, duplicate delivery, partial/full refund and refund-before-completion before enabling checkout. Payment status/history belong to the authenticated owner. No real provider transaction has been verified without owner credentials.

### Static assets and browser caching

Successful content-hashed Vite files under `/assets/` receive `Cache-Control: public, max-age=31536000, immutable`. HTML, including SPA fallbacks to `index.html`, receives `no-cache` so browsers revalidate after deployment. Unhashed files and error responses also revalidate; missing asset files return 404 instead of the SPA shell. API responses retain their existing `no-store` policy. Keep deployable fonts/images in Vite's imported asset pipeline so changing their contents changes their filenames.

Gzip is scoped to public text assets (JavaScript, CSS and SVG), with `Vary: Accept-Encoding`; already compressed WOFF2 fonts and image formats are not recompressed. The existing CSP and same-origin API proxy rules are unchanged, and static responses retain their inherited security headers.

These directives were reviewed against the official Nginx [map](https://nginx.org/en/docs/http/ngx_http_map_module.html), [headers](https://nginx.org/en/docs/http/ngx_http_headers_module.html) and [gzip](https://nginx.org/en/docs/http/ngx_http_gzip_module.html) documentation. Docker/Nginx was unavailable on this workstation, so this is static configuration review, not a verified container deployment. On a capable host, run `docker compose exec web nginx -t`, then verify HTML revalidation, immutable headers on an emitted hashed asset, gzip negotiation for text assets, and a real 404 for a missing asset before exposure.

## Backups and restore

Run PostgreSQL backups using a managed secret or interactive environment, never put passwords in command history:

```sh
docker compose exec -T db pg_dump -U quavik -d quavik -Fc > quavik.dump
# Restore only to a fresh isolated database, then verify before any cutover.
docker compose exec -T db pg_restore -U quavik -d quavik_restore --no-owner < quavik.dump
```

Use a binary-safe shell for dump redirection (POSIX shell or PowerShell 7.4+). Encrypt backups, restrict access, define retention and test restore at least before each release. The restore database must be explicitly created first. Preserve content and evaluator release artifacts alongside DB backups so historical content versions remain interpretable. Do not run restore against retained user data without an approved recovery plan.

## Migrations/content/releases

Flyway files are append-only after deployment. Test each migration on a restored snapshot, back up first, run one migrator, then roll API instances. Do not run Hibernate schema creation in production. Content changes use new immutable versions; import twice to confirm idempotence. Keep old evaluator manifests for historical attempts. Admin edits validate before publication and generate audit events. Archiving removes catalogue discovery while historical evidence retains its version.

## Monitoring and privacy

Monitor private health/readiness, HTTP errors/latency, DB pool saturation, authentication throttles and payment webhook failures. The API uses correlation IDs; do not include source, passwords, reset tokens or email bodies in routine logs. Dashboard metrics derive only from the signed-in user's persisted activity. Development seed accounts are separate and analytics should exclude them. Incident logs/metrics in rooms are authored scenario evidence, never live telemetry.

Set retention policy and provide account deletion before public launch. Current export supports learner data; full deletion and artifact lifecycle hardening remain a release task. No external analytics/tracking service is needed. Test restore, failed SMTP, missing payment keys, expired sessions and worker unavailability during every release.

## Continuous verification

`.github/workflows/verify.yml` prepares native Java/Node checks, original content/aptitude validation and lab regressions, real HTTP and browser workflows. A second disposable job builds Compose, exercises the HTTP suite against PostgreSQL and runs visual/motion/keyboard plus backed reference-feature workflows through compiled Nginx/CSP. This workflow is provided for a capable CI environment and was not run here. It neither deploys publicly nor executes hostile learner code. State-changing browser suites check development mode before writing test data; authentication throttling is respected and evidence uploaded as CI artifacts.
