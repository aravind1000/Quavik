## Recurring memberships - 2026-11-15

V29 adds versioned 1/6/12-month offers, immutable owner/mode mandate snapshots, provider-plan bindings, captured period invoices/payments, deduplicated events and reversals. Razorpay Subscriptions is separate from existing Payment Links used for consumable AI credit purchases. New learning purchases use recurring mandates; earlier one-time purchases retain their provenance and access. Membership access derives from captured current intervals, not a browser return or mandate authentication. There is one ongoing mandate per owner/mode; unknown create outcomes block replacement until reconciled. Cancellation preserves any verified paid period. See [configuration, prices and recovery](subscriptions.md). The dated one-time plan discussion below describes the previous release.

## Historical one-time learning plans and Focus Loft - superseded 2026-11-15

The existing modular monolith now uses V28 for three learning tiers, focus preferences/routines, start-idempotency metadata and per-session policy snapshots. Free is ₹0; the illustrative launch prices are Plus ₹1,499 and Max ₹2,499, paid once. Plus covers Incident Labs; Max also covers company collections. Focus policy is Free3 starts/day at50 minutes, Plus12 at90, Max24 at120, with a common eight-hour credited-time cap and7/30/90-day history windows. These are product experiments rather than validated demand or profitability claims. No subscription, fictitious countdown/discount, or recurring AI benefit is attached to the new plans.

Plan capabilities derive from eligible current-payment-mode entitlements. New parent plans do not create duplicated incident/company grants, so a refund cannot accidentally revoke an independent earlier purchase. A ₹1,000 Plus-to-Max upgrade depends on an active Plus base; refunding the base removes the dependent capability without silently refunding another payment. Existing legacy incident/company purchases retain their original capabilities and eligible monthly AI allowance. New learning tiers do not inherit that allowance; Gemini credits remain a separate ledger and checkout.

The public plan catalogue and owner plan endpoint use current server prices. Administrator price edits use a version check, calculate the upgrade difference and audit the actor; paid order snapshots are immutable. Browser checkout includes the reviewed price version and an idempotency UUID. A pre-order price-change response requires an explicit review before a new authorization. A saved pending request with a different quote cannot reopen an older amount from the new price card: the learner reviews its original payment status, or explicitly checks an unknown request without automatic navigation. Unknown requests are never silently discarded. Existing Razorpay raw-body authentication, captured-state reconciliation and mode isolation remain the payment boundary. No real merchant payment is part of local verification.

Focus elapsed time remains server-owned and excludes pauses. Goals, defaults, reflection/outcome and saved routines are private; updates use versions, exports are bounded/owner-scoped, CSV fields are protected against formula injection, and routine/export entitlements are checked on the server. A running session retains its starting duration policy after a downgrade; subsequent starts use the new limits. Break countdowns are explicitly local and do not add credited focus time. Recorded timer completion never claims attention, mastery or verified coding acceptance.

Legacy interview, portfolio/share, revision and bug-notebook routes are retired with an explicit410 MVC boundary; historical data remains in the owner's export. Standalone code-workspace navigation is retired while its private snippet API remains available for embedded editor saves. Search excludes retired sources and indexes only the current Gemini Studio's owner-filtered metadata. The original legacy interview component is outside the application import graph but retained for historical data/component regressions. Historical controller tests explicitly mock only retirement registration; a separate suite uses the real boundary to prove410 responses, authentication/CSRF and retained export privacy. This is not a production feature toggle.

## Interview Studio boundary - 2026-11-14

The current interview module stays inside the Java 21/Spring Boot modular monolith and React/Vite application. V25-V27 separate rooms, ordered events/artifacts, credit lots/ledger/holds and private profile/report jobs. Gemini Live is relayed by the authenticated API using the official Java SDK; browser permanent credentials and in-process learner code execution are prohibited. Razorpay and existing account/CSRF/admin services are reused. State/audio/billing contracts and limits are in [docs/interview-studio.md](interview-studio.md). This supersedes historical AI-disabled statements below for interviews; unrelated modules remain unchanged.

# Architecture and integration contract

Quavik is an original learning product built from an empty repository. The API uses Java 21 and Spring Boot 4.1.2 with Jackson 3. The frontend uses React/TypeScript/Vite, React Router, TanStack Query, Tailwind and locally bundled Monaco. PostgreSQL is the deployment database; the explicitly labeled H2 2.3.232 native-development profile supports machines without PostgreSQL/Docker. No untrusted learner code runs in the API process or on the host.

## Ownership during build

- backend/: backend agent owns API, migrations, integration tests and build tooling.
- frontend/: frontend agent owns UI, dependencies and UI tests.
- content/ and labs/: content agent owns catalogue, original exercises/lessons and deterministic authored lab regressions.
- runner/, infra/, docs/, root tooling: integration agent owns execution boundary, operations and acceptance evidence.

## Shared content format

content/catalogue.json: object with `version: 1`, `items: []`. Each item has `id` (stable slug), `kind` (DSA, SQL, LESSON, DESIGN, INCIDENT), `title`, `topic`, `difficulty` (Easy, Medium, Hard), `minutes`, `access` (FREE, PACK), `version` (integer), `summary`, `body` (Markdown/plain text), `prerequisites` (IDs), `hints` (strings), `starterCode`, `solution` (protected reference explanation/code), `examples` (array of {input,output,explanation}), `checks` (array of {question,options,answer,explanation}), optional `schema`, `rubric`, `followUp`, `evidence`, `allowedFiles`, `steps`. Do not expose solution/answers to catalogue listing. Paid bodies, hints, artifacts and solution are backend gated. Imported content versions are immutable; admin edits create a new version.

## HTTP contract (JSON, same origin)

- GET /api/config -> {name,tagline,executionAvailable,paymentAvailable,development,price,currency}
- GET /api/auth/csrf -> {token,headerName}; cookies managed by server. Frontend sends header on mutations, refreshes after login/logout.
- GET /api/auth/me -> user or 401. POST /api/auth/register {email,password,displayName,timezone}; POST /api/auth/login {email,password}; POST /api/auth/logout; POST /api/auth/verify {token}; POST /api/auth/forgot-password {email}; POST /api/auth/reset-password {token,password}.
- GET /api/catalogue?kind=&q=&topic=&difficulty=&access=&status=&page=0&size=20 -> {items,total,page,size}; GET /api/content/{id} -> full allowed detail (no solution/check answers); GET /api/content/{id}/solution; POST /api/content/{id}/check {answers:[indices]}.
- GET /api/dashboard -> persisted activity summary. GET/PUT /api/profile; GET /api/export.
- GET/PUT /api/drafts/{contentId} {code}; GET/POST /api/notes, PUT/DELETE /api/notes/{id} {contentId,text}; GET/POST /api/bookmarks {contentId}, DELETE /api/bookmarks/{contentId}.
- POST /api/progress/{contentId} {status:READ|SELF_COMPLETED|REVIEW_REQUESTED}.
- GET/POST /api/attempts?contentId=; POST body {contentId,mode:SAMPLES|SUBMIT|SELF_REPORT,code,report}; worker unavailable returns explicit unavailable, never accepted. GET /api/attempts/{id}.
- GET /api/planner -> {tasks, ...}; POST /api/planner/generate {days:[1..7 Mon..Sun],minutesPerDay,targetDate,goals:[IDs]}; PATCH /api/planner/{id} {status,date,manual}; POST /api/planner/pause {paused}.
- GET /api/revision; POST /api/revision/{id}/feedback {rating:AGAIN|HARD|COMFORTABLE}.
- GET/PUT /api/labs/{id}/progress {step,hypothesis,rootCause,chosenFix,rejectedAlternative,monitoring,reflection,followUp}; POST /api/labs/{id}/hints/{index}; GET /api/labs/{id}/download?variant=starter (reference requires access).
- GET/POST /api/portfolio; PUT /api/portfolio/{id} {title,contentId,explanation,patchSummary,limitations}; POST /api/portfolio/{id}/publish; POST /api/portfolio/{id}/unpublish; POST /api/portfolio/{id}/revoke; GET /api/shares/{token} (public sanitized view).
- GET /api/admin/content; POST /api/admin/content; PUT /api/admin/content/{id}; POST /api/admin/content/{id}/validate, /publish, /archive; GET /api/admin/analytics and /audit.
- POST /api/billing/checkout; POST /api/billing/webhook. Credentials absent => 503, no grant on redirect.
- GET /api/dev/mail (development admin or authenticated own mailbox, never production).

Errors use {message,...}. Page responses are explicit; frontend must not synthesize activity on API failure. Owner predicates derive from session identity, never supplied user IDs.

## Decisions

- Hosted execution is opt-in and unavailable by default. Local practice downloads and authored regression commands work independently. Docker development runner is never advertised as a public sandbox.
- Pricing defaults to USD 19 one-time experiment; configuration belongs server-side alongside name/tagline. AI disabled.
- The current reference-oriented shell uses blue/black and blue/light tokens, self-hosted fonts, compact navigation and original CSS 3D illustrations. Decorative entrances finish within 2.1 seconds; mouse tilt is event-driven and reduced-motion disables it. There is no WebGL loop. Production static assets are content-hashed and immutable; HTML revalidates.
- V7 adds normalized owner-private lists/items, snippets/tags, bug records, pins and server-clock focus sessions. Read/write contracts and limits are in docs/workspace-api.md. Archived or revoked content becomes an unavailable stub without discarding learner work or leaking protected content.
- V8 adds versioned aptitude attempt records, consented/moderated community posts/comments/reports and private support tickets. Aptitude questions are authored in a separately validated server-held bank; answer keys are excluded from question reads. They do not become verified coding evidence and are not yet part of catalogue-based planner/list IDs. Public contributions require moderation and reject normalized protected solution passages; human review remains necessary.
- Private drafts switch account identity before display or storage effects. Markdown never embeds submitted remote images. Community public responses exclude emails/private account IDs; support data remains account-private. Export includes the new owned aggregates.
- Session cookies are HttpOnly/SameSite; CSRF remains enabled. Production cookies require HTTPS. Private data is normalized, not one serialized application snapshot.
- Content import is idempotent on stable ID/version. Historical attempts retain version/provenance.
- Authors preview the latest immutable draft while learners keep the live version. Publication atomically advances the live pointer. Saving a draft never removes its live item. Incident publication requires complete authored fields and matching versioned starter/reference bundles.
- Spring Data JPA manages the account entity/repository. Learning, ownership, publication and queue data use parameterized JDBC under Spring transactions against the same Flyway-owned normalized schema. Explicit owner predicates and conditional updates make the access and state-transition invariants reviewable; this is one monolith/database, with no extra broker.
- The native-development H2 profile exists because this workstation has Java 21 but no Docker/PostgreSQL. It is labeled development-only. Compose targets PostgreSQL; H2 test passes do not establish PostgreSQL behavior. CI includes a separate PostgreSQL Compose verification job, unexecuted here.
- There is one commercial incident-pack product. Admin content `access` selects which incident belongs to free access or that pack; the provisional currency/amount is deployment configuration, not a multi-product billing console. Authored hints/rubrics work without AI; AI is deliberately absent.
- The initial Boot 3.5 slice was upgraded to 4.1.2 after advisory checks, using the same tests in an isolated source copy before promotion. H2 2.4.240 failed a broader connection-lifecycle CHECK regression; the compatible 2.3.232 override passes it. V6 deliberately signs out old sessions and retains study data. A native database/JAR backup preceded the actual migration.
