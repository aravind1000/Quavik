# Interview Studio

Interview Studio is private interview practice using server-owned progression, an optional approved profile, original versioned blueprints, saved artifacts, Gemini conversation, and evidence-linked review. Its scores and progression labels are practice feedback, not hiring decisions or verified coding results.

The current entry is `/interview`. The earlier interview UI and `/api/interviews` namespace are retired. `/interview?legacy=1` shows an explicit retirement notice, and retained records remain in the authenticated account export. The current `/api/interview-studio` namespace is separate and remains available.

## Starting and joining

The normal path is **Set up interview → pre-join → Join interview**. The room keeps a large interviewer tile during conversation and a required local candidate-camera preview. Coding and whiteboard panels open alongside the call when needed. Optional personalization is collapsed in setup; category and difficulty select a matching published blueprint. A custom role is retained when those preferences change.

Before the device check, the server quote shows available interview credits, an existing reservation, and the maximum for this round. Study coins are a separate balance. If a verified new learner needs an eligible welcome grant, the single **Join & use free credits** action explicitly claims it before checking the round's funding. This does not buy credits or bypass the ledger. If no eligible grant or sufficient reservation exists, Get Credits remains available. A funded, still-valid held reservation can resume even when unreserved available credits are zero.

Keep the page open while it says Connecting. Pending-provider heartbeats and periodic room checks preserve the JOINING lease without charging active time. A real provider can take several seconds to answer. The connection still has a bounded deadline and an invalid/expired reservation cannot keep it alive. Refresh or reconnect restores the saved room; it does not create a new grant or silently restart a completed round. If an older failed round's reservation has already been released, use **Retry this round** to create a new attempt. **Review saved workspace** opens existing artifacts without starting microphone capture or a billable provider connection.

Camera and microphone are required for joining or resuming the current interview flow. Pre-join requests both permissions automatically once after the learner enters it; the browser still requires consent. One Join action activates audio and authorizes the displayed round maximum. An eligible welcome grant is claimed only by the explicitly labelled Join action when needed. Device loss stops forwarding audio and pauses the round; a fresh readiness check is required to resume. Camera frames stay local and do not affect scoring. Server device declarations are auditable client readiness claims, not hardware attestation or proctoring. Captions remain available, and private history, reports and saved work can be reviewed without joining or granting devices. Typing is not a device-check bypass. Mute and Finish answer send the audio-stream-end signal only once the connection is ready. Leaving or hiding the room releases capture.

The V30 experience uses chronological, role-labelled conversation context with the typed company/role and approved profile. Questions are audited as warmup, main or follow-up. Each main thread permits up to three useful evidence-grounded probes, with a bounded round total; this is a maximum, not a quota the interviewer must exhaust. Learner answers and permitted saved artifacts supply the evidence. Repeated tool calls cannot add another question or discard code/diagrams. No camera appearance, movement, emotion or accent assessment is used.

New illustrative TEST packs are 30/90/240 active-minute credits for INR 179/449/999. Purchased minutes do not expire. Only untouched default old pack sales are retired; authored offers, existing balances and frozen pending orders are preserved. An untouched default welcome policy changes from 15 to 30 for future first claims, without reissuing previous grants. Account → AI credits opens the private wallet. Credits remain separate from learning subscriptions and Quavik Coins. These are pilot prices, not measured provider costs or a profitability claim; retained Gemini context, transcription, evaluation, images and retries can add cost beyond headline audio rates. The research report includes sensitivity scenarios that can exceed these prices. Measure actual provider usage and review margins before enabling merchant LIVE sales.

## Current experience verification (2026-11-15)

The locally running artifact is `8933761F75934CAED18B42E293BDA5C5CF8105D19B4FD23571D5BB44E657875E`, schema V30. The retained database was cold-backed-up with a matching hash before migration. Fifteen health/access checks and readonly native interview/pricing checks passed; disposable services were stopped.

Frontend checks passed 674 tests plus type/lint/format/build. The backend full suite passed 474 tests with zero failures/errors and 48 explicit skips: 46 opt-in older PostgreSQL duplicates, Docker and host symlink privilege. Fourteen workflow checks ran on actual guarded PostgreSQL; 19 financial cases were additionally reexecuted there. The final browser cohort passed all ten workflows using actual fake-device PCM transport and an explicitly synthetic model/evaluator. Overlapping focused cohorts are not added to those totals.

Real Gemini received original offline synthetic speech and returned audio and both actual ASR transcripts on the final build. Its stricter third spoken-follow-up assertion reached the 100-second probe deadline, after the second answer completed at 88.6 seconds; it is recorded as incomplete. An earlier 0707 probe accepted a real answer-grounded follow-up. Neither proves a full multi-round interview, physical-device quality or long-session rollover. No physical camera/microphone or real payment was used.

See the [current summary](reports/interview-experience-summary.json), [browser proof and pricing assumptions](reports/interview-experience-browser.json), [actual-provider boundaries](reports/interview-experience-real-gemini.json), and [desktop/mobile screenshots](screenshots/interview-experience/). The report links exact commands, logs, source hashes, migration preservation and remaining production gates.

For a manual check, sign in at `/interview`, type a company and target role, review the round budget and enter pre-join. Allow both devices, test the speaker, and use the single Join action. Speak an answer with a concrete technical choice, then check that the next probe refers to that choice. Pause or stop a device and confirm usage stops; recheck and resume to confirm saved code and diagrams remain. Review the private report, then open Account → AI credits. Do not use a real card in the labelled TEST checkout.

## Local setup

Use Java 21, Node 24, and the repository's existing development setup. From the repository root:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.10'
cd backend
.\mvnw.cmd package
cd ..\frontend
npm ci
npm run build
cd ..
node scripts/dev.mjs
```

Open `http://127.0.0.1:5173/interview`. The frontend proxies `/api` to the backend; do not open static HTML with `file://`. Native development uses the explicitly selected `native-dev` H2 profile. Deployment uses PostgreSQL and the existing authenticated session/CSRF configuration.

Configure these **server-only** environment variables before launching the API:

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Gemini API credential; never put it in a `VITE_` variable or browser storage. |
| `GEMINI_INTERVIEW_ENABLED` | Enables the provider boundary. `false` keeps configuration failures explicit. |
| `GEMINI_INTERVIEW_TEXT_MODEL` | Account-accessible model supporting structured JSON and the submitted image evidence. |
| `GEMINI_INTERVIEW_LIVE_MODEL` | Account-accessible Gemini Live model. Text-model access does not prove Live access. |
| `GEMINI_INTERVIEW_VOICE` | Supported Live voice identifier. |

The model identifiers in `.env.example` are configurable defaults. Check current model availability for the actual Google account and region before enabling a paid deployment. No real provider access, quota, microphone hardware, or production capacity is established by mocked integration tests.

Native startup reads the root .env.local. Docker Compose keeps the existing .env contract (api.env_file and interpolation); follow the Compose setup in README and configure its server values explicitly rather than assuming Docker reads .env.local. Do not place credentials in build arguments or VITE_ values. Root and nested .env/.env.local files are excluded from the Docker build context; .env.example contains placeholders only.

The backend uses the official Google Gen AI Java SDK. Relevant primary documentation: [Gemini Live](https://ai.google.dev/gemini-api/docs/live), [structured outputs](https://ai.google.dev/gemini-api/docs/structured-output), and [API keys](https://ai.google.dev/gemini-api/docs/api-key). There is no OpenAI fallback in the new studio.

For production, configure HTTPS and WebSocket proxying, private upload storage, database/file backups, retention monitoring, mail, and real payment credentials separately. Browser microphone access requires a secure context, with localhost accepted for development. The API key stays on the server; the browser receives a short-lived, session-bound local connection ticket.

## Room state and audio architecture

The existing Spring Boot API owns the room. The browser exchanges an authenticated, one-use 30-second ticket for the same-origin WebSocket at /api/interview-studio/live. The relay uses the official Google Java SDK; permanent credentials and provider resumption handles remain server-side. Allowed origins, current persisted login sessions, owner predicates, one active room per learner, global connection admission, frame bounds, and rate limits apply independently of model instructions.

The microphone AudioWorklet resamples mono audio to little-endian PCM16 at 16 kHz. The browser sends bounded 100 ms chunks; the relay forwards them to Gemini Live. Returned PCM16 at 24 kHz is scheduled through a bounded playback queue. An interruption drains queued playback promptly. Captions are provider transcriptions; synthetic test captions are explicitly identified in test fixtures. Ordinary spoken answers do not depend on browser Web Speech recognition. Device/camera previews stay local; raw microphone audio is forwarded for AI processing but is not written to application storage. Separate explicit consent would be required for any future recording feature.

A single room coordinator serializes prompts, provider proposals and playback interruption. Pausing or leaving closes capture/playback and the provider connection. Leases and heartbeats recover abandoned rooms; reconnects use saved questions, artifact versions and bounded context, with private Gemini resumption handles when available. Context compression uses a 16,000-token trigger and an 8,000-token sliding-window target. Bounded frozen company/role/round facts are also retained as explicitly untrusted data in the system instruction; resumes, transcripts, code and images are excluded from that pin. A provider rollover starts an unbilled reconnection, rather than assuming one socket can last the entire journey. Startup and reconnection have bounded deadlines. Live transport/provider failures retain the room and explain recovery; they never produce a successful interview or test result.

The current plain `gemini-3.8-live` configuration explicitly uses `BLOCKING` tools: the server accepts a question proposal before the interviewer speaks it, then the interviewer waits silently for the learner. The extended-thinking variant supports different tool behavior and is not a tested interchangeable override. Validate model capability changes against Google's current documentation and SDK contract before changing the configured Live model.

| State | Permitted next work |
| --- | --- |
| DRAFT / READY | Review setup/profile and the maximum quote; authorize Join. Current creation produces READY. |
| JOINING | Acquire an owned connection lease; pause or abandon if connection setup fails. |
| IN_PROGRESS | Speak, discuss approved facts, save code/board, pause, or explicitly confirm round completion/end. |
| PAUSED | No active-time charge; resume the same evidence within the hold window, evaluate, or end. |
| RECONNECTING | Recover the current round without restarting completed turns; no charge while disconnected. |
| EVALUATING | Persist the bounded evidence snapshot and evaluate; artifacts remain read-only. |
| ROUND_COMPLETE | Inspect ADVANCE, RETRY_RECOMMENDED or INSUFFICIENT_EVIDENCE; continue if eligible, retry, or explicitly Practice anyway. |
| COMPLETED | Review/export/compare the report; retry creates a new preserved attempt. |
| RECOVERABLE_ERROR | Retry the failed evaluation or create a new round attempt using retained evidence. |
| ABANDONED | Preserve reviewable evidence and settle existing usage; an explicit retry creates another attempt. |

Task kind is separate from room state: INTRO, RESUME_DISCUSSION, VOICE_QUESTION, CODING, WHITEBOARD, BEHAVIORAL or CANDIDATE_QUESTIONS. Client actions carry a UUID request key and expected version. Artifact versions are independent, so changing a panel does not overwrite another saved artifact. Ordered server events and provider tool IDs prevent duplicate application of retried proposals. Every model tool call is validated as a proposal; it cannot mint credits, select arbitrary build commands, change authoritative scores or bypass progression.

## Credit accounting and payment rules

The initial disclosed rate is one credit per 60 active seconds. Accounting stores integer seconds, carries fractional heartbeat intervals, and displays fractional credits; it does not round every started minute upward. Focused coding and whiteboard time count while the round is active. A round reserves its full quoted maximum only after explicit authorization. Evaluation and report generation are included in that authorization; a failed report retry does not buy another interview.

Connecting alone is not delivered service. Each initial/reconnected provider connection remains unbilled until the relay accepts its first usable interviewer audio or nonblank interviewer caption. Metadata, learner audio and tool acknowledgements cannot start metering. The initial-output deadline closes a provider that never responds, even if learner audio continues. Explicit pauses, reconnection and detected failure downtime do not add active seconds. Heartbeats, persisted checkpoints and bounded recovery protect both usage and unused reservations after crashes. A paused hold is bounded to five minutes; a disconnected hold has a two-minute recovery window. Settlement releases unused reserved time. Concurrent tabs cannot reserve the same available lot twice.

The immutable ledger records grants, spends and reversals, with separate lot allocations and reservation state. Balances may become negative if already-consumed purchased credits are reversed after refund/dispute; subsequent paid use must resolve the funding shortfall. Financial rows are retained when private interview content is deleted. Expired lots do not fund new reservations, while existing valid allocations have defined settlement behavior. Purchased lots are non-expiring by default. Free grant expiries are disclosed in Get Credits and the admin policy.

Welcome credit is granted once to a verified account. Configurable monthly allowances are claimed once per UTC month for an existing eligible paid entitlement and expire at the next UTC month boundary. Learning memberships use the separate recurring subscription service; buying AI credits does not start a subscription. The earned reward is claimed once after server-verified completion, retained learner participation and the configured active-duration minimum, regardless of score. The illustrative default is 300 seconds. Promo codes are hashed and have server-enforced expiry, redemption caps and per-user uniqueness. Changing a policy does not rewrite historical ledger entries.

Illustrative credit packs are seeded in TEST mode only. Razorpay hosted Payment Links reuse the existing billing adapter; card/payment credentials are handled by the provider. Orders snapshot server prices, currency, credit quantity and mode. Browser return parameters never grant credits. Raw-body webhook signatures, stable provider event IDs, captured-state verification and locked grants prevent duplicate or out-of-order issuance. Reconciliation can recover missed events. Any positive refund reverses that order's full credit contribution once; lost disputes require server-verified terminal provider state, while open/won disputes only add audit history. A credit-pack purchase does not grant learning-content access.

Admin templates, rubrics, pack prices, promo and allowance settings are versioned and audited in the existing administration area. Provider secrets remain environment-managed; they are not editable or readable through learner/admin JSON. Do not switch TEST and LIVE or publish production prices without the owner's explicit operational configuration and real test-account verification.

## Private profile and resume flow

1. Open profile preparation and either write facts manually, upload a PDF/DOCX, or skip the profile entirely.
2. An upload creates a queued private extraction job. Polling shows its actual state and progress; parsing does not invent a completed profile.
3. Review the suggested fields. The parser extracts bounded text and recognizes explicit skills/summary lines; it does not infer employers, experience duration, achievements, or qualifications.
4. Correct the facts and explicitly approve the profile. Unapproved profiles cannot be attached to a new interview.
5. The session freezes the approved structured facts and the selected blueprint edition. An explicit in-call profile attachment can add approved facts only when the session has no existing profile snapshot; the server records that attachment. Editing the profile or blueprint later does not rewrite historical context.

Profiles support summary, target role, optional years of experience, skills, experience entries, projects, and education. Unknown facts remain blank. Updates require `expectedVersion`; stale writes return 409 without overwriting the saved profile.

Upload limits are enforced on the server:

| Input | Limit / behavior |
| --- | --- |
| File | 2 MiB; PDF/DOCX extension and matching file signature required. |
| Multipart envelope | 3 MiB, on the resume endpoint only; ordinary API requests keep their existing bound. |
| PDF | At most 20 pages; encrypted/protected or textless scanned documents fail extraction. No OCR is claimed. |
| DOCX | At most 100 ZIP entries and 8 MiB expanded data; traversal, external relationships, DTD/entities, macros, and embedded OLE content are rejected. |
| Extracted text | At most 40,000 characters. |
| Queue | Atomic per-owner cap of 10 retained uploads; global admission checks reject at 100 queued/parsing jobs. The latter is not a distributed semaphore across concurrent owners. |
| Parser | One bounded executor slot per API process, 15-second wait, at most three attempts; interrupted leases are recovered. |

The established extractors are [Apache PDFBox 3.0.8](https://pdfbox.apache.org/download.cgi) and [Apache POI 6.0.0](https://poi.apache.org/download.html). Filenames are display metadata only. Storage uses generated UUID keys outside public assets; no endpoint serves arbitrary uploaded files.

Configure the storage directory with Spring property `quavik.interview-studio-upload-dir` (environment equivalent `QUAVIK_INTERVIEW_STUDIO_UPLOAD_DIR`), default `./data/interview-studio/resumes` relative to the backend process. Give the service account exclusive access. Do not mount it under the web root.

The extraction timeout cancels a Java future. It cannot forcibly terminate a parser library that ignores interruption. A separate resource-constrained document-processing process/container remains a production hardening requirement for hostile public uploads; the in-process executor is not a hard memory or CPU sandbox.

## Blueprints and rubrics

Nine original, explicitly generic/provisional blueprints cover TECH, MANAGEMENT, and GENERAL categories at BEGINNER, INTERMEDIATE, and ADVANCED levels. They contain three, four, and five rounds respectively. They do not claim to reproduce any employer's interview process.

An administrator can create an edition, preview it, publish it, or archive it at `/admin` in the Interview Studio section. Saving a new edition preserves the currently published edition until explicit publication. Save, publication, and archive require the current expected version and create audit records.

Each round freezes its title, task kind (`CODE`, `WHITEBOARD`, or `TEXT`), prompt, allotted minutes, threshold, and weighted rubric. Criteria have stable IDs, descriptions, required flags, and allowed evidence types. Factual non-generic templates require a source URL and checked date; generic templates are labeled as original provisional practice.

The seed thresholds are 5.5, 6.5, and 7.5 by level. These are transparent practice thresholds, not empirically validated hiring cutoffs. Admin edits can change future editions. Missing required evidence always produces `INSUFFICIENT_EVIDENCE`; a high partial average does not override that rule.

## Evaluation and reports

Gemini receives bounded submitted learner transcript/artifact evidence plus frozen question/rubric context. Saved whiteboard PNGs may be submitted as image bytes after signature, byte-size, and image-dimension checks. Binary image data is removed from the textual evidence payload. Arbitrary URLs are not fetched.

The model returns advisory criterion scores, short explanations, and evidence IDs. The server validates the IDs against actual submitted evidence and computes the weighted score and outcome. Unknown evidence is discarded; missing supported evidence becomes `UNASSESSED` with no invented score. Camera appearance, accent, personality, protected traits, and hiring suitability are excluded from the assessment instructions.

Evidence labels have distinct meanings:

| Label | Meaning |
| --- | --- |
| `REVIEWED` | Submitted evidence was reviewed; this does not mean executable tests passed. |
| `UNASSESSED` | There is no supported evidence for that criterion. The score remains null. |
| `TESTED` | Reserved for actual trusted evaluator evidence. This implementation does not assign it from Gemini or local browser runs. |

If no evidence exists, deterministic insufficient-evidence feedback needs no provider call. If evidence exists but Gemini is unavailable, evaluation returns an explicit unavailable/error state with a null score. The core retains the artifacts and supports recovery; it does not turn infrastructure failure into a passed or failed learner test.

Report generation is a durable local job over the saved evaluations. It makes no extra Gemini call and does not debit interview credits. Repeating a request UUID, or requesting the exact same frozen snapshot under a different UUID, returns the same job. Interrupted leases recover with a bounded attempt count.

The overall report includes the latest completed evaluation for each planned original blueprint round. Selected-round practice assesses only its frozen selected slot and is labeled as selected-round practice; it does not imply completion of the full journey. Earlier attempts remain visible; an unfinished retry does not replace a completed attempt. Missing planned rounds yield `INSUFFICIENT_EVIDENCE`. A partial numeric average, when available, is explicitly accompanied by that limitation. Comparison reports warn that different prompts, templates, or rubrics are not directly comparable.

Practice suggestions resolve to actual current published catalogue items; paid activities route to pricing when access is missing. They are generic next-practice options, not a claim of personalized mastery or a fabricated course recommendation.

## Credits and execution boundaries

Interview-time credits are separate from study coins and content-pack access. One interview credit represents 60 server-metered active seconds. Review the server quote and maximum round duration before joining. Reservations, settlement, allowances, refunds, and payment-mode isolation are owned by the credit ledger, not by browser timers or provider tool arguments.

Local code execution, when offered by the existing isolated browser runner, remains `LOCAL_UNVERIFIED`. The trusted studio execution endpoint returns 503 when its evaluator is unavailable. Neither local output nor Gemini commentary creates verified acceptance.

## API map

All private paths below are relative to `/api/interview-studio`. Session cookies, CSRF for mutations, and server-side owner predicates apply; administrator paths require ADMIN.

| Path | Behavior |
| --- | --- |
| `GET /catalogue` | Merged published blueprints and actual provider/capability metadata. |
| `/profiles`, `/profiles/{id}` | Owner-scoped list/create/read/CAS update/delete. |
| `/resumes`, `/resumes/{id}`, `POST /resumes/{id}/retry` | Private multipart upload, status, explicit deletion, bounded failed-job retry. |
| `GET /blueprints/{id}` | Current published edition only. |
| `/sessions`, `/sessions/{id}` | Core session creation, detail, deletion. |
| `POST /sessions/{id}/actions` | Idempotent, versioned core state transitions. |
| `PUT /sessions/{id}/artifacts/{kind}` | Versioned owner artifacts; saved artifacts do not authorize an implicit transition. |
| `POST /sessions/{id}/live-ticket` | Short-lived connection ticket; no provider API key. |
| `GET /sessions/{id}/report` | Latest report job or honest `NOT_REQUESTED` state. |
| `POST /sessions/{id}/report/jobs` | Snapshot request with `clientRequestId` UUID; `/report` is an alias. |
| `GET /reports/{jobId}` | Job status and result when available. |
| `GET /history` | Owner report history with bounded pagination. |
| `GET /reports/compare?left=...&right=...` | Owner-only report comparison using report IDs. |
| `GET /reports/{jobId}/export` | Private JSON attachment, `Cache-Control: no-store`. |
| `DELETE /reports/{jobId}` | Remove the private report job/snapshot/result, without changing financial records. |
| `/api/admin/interview-studio/blueprints` | Versioned admin CRUD, preview, publish, and archive. |

## Retention and operations

Original resume bytes and extracted text expire after they are **strictly older than 30 days**. Each worker tick removes at most ten originals; an actively `PARSING` row is excluded. File deletion failure keeps its metadata for a later sweep. Editable profiles remain until the owner explicitly deletes them.

An orphan sweep inspects at most 200 direct storage entries per tick and deletes only old, unreferenced, canonical UUID `.bin` regular files within that same ten-delete budget. It never follows symbolic links, recurses into directories, or removes unrelated filenames. Referenced files are protected regardless of job status. Large directories may need multiple passes and operator monitoring; this is a bounded sweep, not an exact deletion-time SLA.

Deleting a resume does not erase an already-approved profile or facts frozen into an earlier session. Deleting the profile does not rewrite earlier session snapshots. Delete the relevant session to remove its transcript, artifacts, frozen private context, and associated reports. Minimal financial/audit references remain as required by the accounting model. Configure backup retention separately; deleting live data cannot erase prior backups or previously downloaded exports.

An hourly core sweep removes private session content from at most ten `COMPLETED`, `ABANDONED`, or `RECOVERABLE_ERROR` sessions whose last update is strictly older than 90 days. It uses the same private-content deletion path, retaining minimal financial references. Active rooms are excluded. Thus the default policies are 30 days for original uploads/extracted text, 90 days for these inactive final/recoverable sessions, and explicit owner deletion for editable profiles. Cleanup depends on scheduling being enabled and is not an exact-time deletion SLA.

Workers use transactional row claims, lease tokens, `FOR UPDATE SKIP LOCKED`, and bounded batches. Defaults:

| Spring property | Default |
| --- | --- |
| `quavik.interview.scheduling-enabled` | `true`; disables all interview scheduling when false. |
| `quavik.interview-studio-jobs-enabled` | `true`; controls resume/report worker ticks. |
| `quavik.interview-studio-job-delay-ms` | `1500`. |

Tests disable scheduling and call `InterviewStudioResumeService.runOne()`, `cleanupExpired()`, and `InterviewStudioReportService.runOne()` explicitly. Operators should monitor old QUEUED/RUNNING/PARSING jobs, parse failures, storage capacity, expired leases, and repeated provider failures. A failed job is not a successful analysis.

## Actual provider connectivity checks - 2026-11-14

Using only synthetic connectivity prompts and the server-only configured key, the official SDK Live connection returned 35,522 PCM bytes, output transcription and a completed turn in 2.8 seconds. A second probe through the actual production GeminiSdkInterviewGateway returned schema-valid structured JSON in 18.9 seconds with its normal 4,096-token budget and 24-second attempt bound. The earlier minimal 128-token/15-second text probe timed out; it remains recorded as a failed small-budget probe, not a failed or passed application evaluation. A separate actual multimodal gateway call correctly identified API, Queue and Worker left to right in a synthetic diagram in 18.7 seconds. No raw provider responses, image/audio files or learner content were saved. These calls establish configured text/voice/vision boundaries, not real microphone quality, full adaptive ASR/tool behavior, interview assessment quality, quota resilience or long-session rollover.

The active backend/frontend/launcher audit found no OpenAI endpoint, provider adapter or OpenAI interview setting. The launcher also strips old OpenAI keys from frontend/practice children. Historical stored interview provenance and old private configuration/backups are retained; this is not a repository-wide historical-data purge. A credential entered in .env.example has been removed from that example; the ignored server-only .env.local supplies configuration.

## Earlier verification and reusable manual checklist

The results below describe earlier snapshots. The 2026-11-15 experience follow-up in `BUILD_STATUS.md` and the `reports/interview-experience-*.json` artifacts supersede their device policy, pack defaults, artifact hash and current verification claims. Earlier failures and successful pilots remain separate; they are not added together as unique checks.

The start/join follow-up on 2026-11-14 repaired two real pending-provider disconnects: the browser's five-second heartbeat was treated as active-time usage during JOINING, and the periodic room check closed a still-connecting provider. A real authenticated Gemini room reproduced the premature close before the repair. The repaired room returned ready in 1,266 ms, actual audio/captions and an accepted question action, then paused successfully. See [sanitized real-room evidence](reports/interview-studio/real-private-room-join.json). No candidate speech was submitted in that smoke; physical microphone/ASR and full adaptive interview quality remain unverified.

Repair checks, from `backend/` with Java 21:

```powershell
.\mvnw.cmd test '-Dtest=InterviewStudioIntegrationTest,InterviewStudioRelayProtocolTest,InterviewCreditIntegrationTest,GeminiSdkInterviewGatewayTest,GeminiSdkLiveProviderTest,InterviewStudioContentIntegrationTest'
.\mvnw.cmd test '-Dtest=InterviewStudioRelayProtocolTest'
```

The repair cohort passed 81/81; the subsequent strengthened registered-room periodic-check cohort passed 11/11, each with zero failures/errors/skips. Logs: `backend/target/interview-studio-pending-sync-focused.log` and `backend/target/interview-studio-pending-tick-proof.log`. The packaged and running native JAR hash is `B9ECAB5C64DE586E9E3EF8575929EBCB2EAE82B82FE65FC63EF879F1E2C66878`.

From `frontend/`, the current repair tests passed 56/56, including held-credit entry, setup alignment, expired-attempt retry, device lifecycle and audio-end readiness:

```powershell
node node_modules/vitest/vitest.mjs run src/interview-studio.test.tsx src/interview-studio-room.test.tsx src/interview-studio-live.test.ts src/interview-studio-audio.test.ts --maxWorkers=1 --no-file-parallelism
npm run build
```

The build includes full TypeScript, practice assets, vision-asset verification and Vite production output. Changed-file lint/format also passed. Current logs use the `frontend/test-results/studio-lobby-` prefix. The final browser cohort passed all six workflows in 83.24 seconds with no failures, skips or flaky results. Its first case begins with a genuinely uncredited verified account, claims the welcome grant through the UI, remains unbilled through a six-second provider connection and periodic heartbeat/check, and verifies visible Join/quote controls at1440×1000 and390×844 before any auto-scrolling click. Finish answer reaches the actual WebSocket audio-end handler. The other cases exercise profiles, saved code/diagram/report, ownership/CSRF, published template versions and active logout revocation.

See the [current repair summary](reports/interview-studio/start-join-summary.json), [browser fixture boundaries](reports/interview-studio/start-join-browser.json), and [15 current screenshots](screenshots/interview-start-join/). The provider and media in those browser workflows are deterministic synthetic fixtures, not ASR or real-microphone proof. An earlier rerun exposed duplicate titles in the test's admin data; the final run selects its own uniquely titled blueprint without weakening snapshot assertions. Those earlier failed pilots are retained separately. The normal application was safely restarted from a hash-checked cold database backup, schema27 needed no migration, all health/readiness checks passed, and temporary test ports were released. Earlier cohort results below are historical snapshots.

Run the focused tests from `backend/`:

```powershell
.\mvnw.cmd test '-Dtest=InterviewStudioContentIntegrationTest'
```

The class exercises real authored PDF/DOCX extraction, hostile archive limits, private ownership/CSRF, profile approval/CAS, immutable admin publication, bounded multimodal evidence, weighted/null score semantics, durable report idempotence/recovery, retries per original slot, selected-round scope, provider-secret export exclusion, concurrent upload admission/deduplication, fixed-clock original/orphan retention, and explicit worker scheduling guards. Gemini responses are mocked structured fixtures; these tests do not establish live provider or microphone quality. Actual run results belong to the generated Surefire reports and final task handoff; do not infer a passing run from this command being documented.

On 2026-11-14, the final focused content class passed **18 tests, zero failures/errors/skips**; see `backend/target/interview-studio-content-18.log` and `backend/target/surefire-reports/com.quavik.InterviewStudioContentIntegrationTest.txt`. The updated private-search class separately passed ten tests, retained in `backend/target/interview-studio-content-search-final.log`. These are local integration results; external Gemini and production deployment remain separate verification gates.

The final isolated browser cohort passed **five journeys in 43.4 seconds**, with zero failures, skips, or flaky results. Evidence: `frontend/test-results/gemini-studio-release4-results.json`, `gemini-studio-release4-evidence.json`, and the viewport screenshots in `frontend/test-results/gemini-interview-studio/`. This covers native Chromium fake-device capture through the real AudioWorklet/WebSocket path, actual JavaScript local output, automatic private code/board saves, PNG/JPEG handoff, pause/reload, structured fixture review, private report export/idempotence, admin version publication, and active-session logout revocation. The Gemini responses are deterministic test fixtures; these results do not establish real ASR or hardware microphone quality. Earlier failing pilots remain separate evidence of the bugs repaired.

To reproduce that cohort, first build the frontend and run the backend tests so the test-only bootstrap and dependency classpath exist. Reserve disposable ports 4173/8081/5142; never redirect this harness to a retained database. In a repository-root PowerShell terminal:

```powershell
$env:QUAVIK_GEMINI_STUDIO_QA = 'true'
$env:UI_BASE_URL = 'http://127.0.0.1:4173'
$env:QA_API_URL = 'http://127.0.0.1:8081'
node frontend/scripts/prepare-gemini-studio-qa.mjs
& "$env:JAVA_HOME\bin\java.exe" '@backend/target/gemini-studio-browser-qa.args'
```

In another terminal, start the built UI from `frontend/` with `$env:API_PROXY_TARGET='http://127.0.0.1:8081'` and `npm run preview -- --port 4173 --strictPort`. The separate browser-practice service on port 5174 must be healthy for the JavaScript run (`npm run practice:serve` from `frontend/`, if it is not already running). Then run this from `frontend/`, with the same three QA environment variables set:

```powershell
$env:PLAYWRIGHT_JSON_OUTPUT_FILE = 'test-results/gemini-studio-results.json'
npx playwright test tests/gemini-interview-studio.spec.ts --workers=1 --reporter=list,json --output=test-results/gemini-studio-artifacts
```

`GeminiStudioBrowserQa` exists only in test sources. It forces an in-memory database, loopback ports, synthetic provider settings, and test payment settings regardless of inherited credentials. It offers no arbitrary credit-grant endpoint. Stop only the dedicated QA processes after verification; the normal application and its retained data are separate.

Before real use:

- [ ] Confirm actual Gemini text and Live access, billing/quota, supported voice, HTTPS microphone permission, and reconnect behavior using an explicitly authorized test account.
- [ ] Upload only a synthetic PDF/DOCX. Verify progress, explicit fact approval, skipped profile, and missing-fact behavior.
- [ ] Create a session, confirm frozen profile/template version, save code and whiteboard evidence, refresh, and verify persistence.
- [ ] Trigger provider unavailability and verify no invented score, retained drafts/artifacts, explicit recovery, and correct reservation settlement.
- [ ] Review evidence IDs, null criteria, transparent thresholds, retry aggregation, private export, comparison, and deletion using two separate accounts.
- [ ] Publish and archive a new blueprint edition; verify existing sessions retain their original snapshot.
- [ ] Exercise payment TEST mode separately from LIVE, refunds, credit reservations, and reconciliation; no browser return parameter may grant credits.
- [ ] Validate PostgreSQL migrations/row claiming and deployment WebSocket/timeouts; local H2 success alone is not deployment proof.
- [ ] Verify upload storage permissions, 30-day cleanup, backup lifecycle, monitoring, and the separate document-parser isolation requirement.

The initial headless Chromium configuration returned NotSupportedError from getUserMedia even with permission granted. Explicit fake-device and fake-UI flags enabled native synthetic capture and the actual AudioWorklet/PCM pipeline. The denial test injects a labelled NotAllowedError only after independently confirming the browser permission state is denied, because fake-UI bypasses that state. Preserve these fixture boundaries: application transport, state, artifacts and metering can be verified, but physical microphone quality, real ASR and a real Gemini adaptive interview require separate tests.

Operational limits include English-only interviews, generic illustrative company contexts, and no direct administrative arbitrary wallet-adjustment screen. Administration manages published grant/promo policies and prices; it does not bypass the immutable ledger. Learning memberships and AI-credit purchases have separate billing rules.

Unverified external services and unavailable execution remain explicit blockers. A successful application build alone does not make the feature production-ready.

Current review artifacts: [verification summary](reports/interview-studio/summary.json), [browser evidence](reports/interview-studio/browser-evidence.json), and [screenshots](screenshots/interview-studio/). The retained local database was cold-backed-up with a matching SHA256 before applying migrations 25-27; the running native JAR matches the final tested artifact. UI/API/readiness returned200, and unauthenticated private catalogue access returned401. Disposable QA services were stopped.

References checked on 2026-11-14: [Google Live API](https://ai.google.dev/gemini-api/docs/live), [session management](https://ai.google.dev/gemini-api/docs/live-api/session-management), [Google model catalogue](https://ai.google.dev/gemini-api/docs/models), [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test/), and the [public workflow reference](https://unstop.com/blog/what-is-an-ai-mock-interview/amp). Quavik uses original templates and generic company-style context; competitor counts or official hiring-process claims are not imported.
