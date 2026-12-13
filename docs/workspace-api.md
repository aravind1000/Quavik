# Private learning workspace API

The workspace uses the existing same-origin server session. Every `/api/workspace/**` endpoint requires authentication, and every mutation requires a current CSRF token. Account identity comes from the session. Another account's object ID returns 404; caller-supplied account IDs are never used. These records contain personal learning work, not verified coding evidence.

## Lists

| Method/path | Request | Response |
|---|---|---|
| `GET /api/workspace/lists?q=` | Optional title/description search, at most 100 characters | Array of `{id,title,description,itemCount,createdAt,updatedAt}` |
| `GET /api/workspace/lists/{id}` | Owned ID | Detail with ordered `contentIds` and `items` |
| `POST /api/workspace/lists` | `{title,description?,contentIds?:[]}` | Saved detail |
| `PUT /api/workspace/lists/{id}` | Same fields | Saved detail; omitted `contentIds` preserves the current order |
| `DELETE /api/workspace/lists/{id}` | Owned ID | `{deleted:true}` |
| `POST /api/workspace/lists/{id}/items` | `{contentId,position?}` | Detail; omitted position appends |
| `PUT /api/workspace/lists/{id}/items` | `{contentIds:[ordered IDs]}` | Replaces the ordered selection transactionally |
| `DELETE /api/workspace/lists/{id}/items/{contentId}` | Owned list/item | Detail with compacted zero-based positions |

Limits are 50 lists per account, title 100 characters, description 2,000 characters and 200 distinct items per list. New entries must identify published, accessible content. List resolution reads the live published version and enforces pack access. An archived or inaccessible existing entry becomes `{contentId,position,available:false,reason:"UNPUBLISHED"|"ACCESS_REQUIRED"}` without protected details. Existing unavailable entries can be reordered or explicitly removed. Available entries contain safe title/kind/topic/difficulty/minutes/access/version metadata and never solutions, hints or evaluator material.

## Code snippets and investigations

Snippets use `GET/POST /api/workspace/snippets` and `GET/PUT/DELETE /api/workspace/snippets/{id}`. Write bodies are `{title,language:"JAVA"|"SQL",code,description?,contentId?,tags?:[]}`. The list returns metadata and tags; open the owned detail endpoint to fetch code. Optional `q` searches title, description and tags, and `language` filters the two supported metadata values. Limits: 200 snippets, title 100, code 100,000, description 2,000 characters, and eight tags of at most 24 characters each. Code whitespace is preserved. Tag display case/order is retained separately from its derived search key. Snippets are stored as private text; saving a SQL or Java fragment does not execute it or establish correctness.

Investigations use `GET/POST /api/workspace/bugs` and `GET/PUT/DELETE /api/workspace/bugs/{id}`. Write bodies are `{title,description?,status:"OPEN"|"INVESTIGATING"|"RESOLVED",contentId?,rootCause?,resolution?}`. Optional `q` and `status` filter the owned list. Limits: 200 records, title 120 characters and description/root-cause/resolution fields 16,000 characters each. Responses label their provenance `SELF_REPORTED`. Marking an investigation resolved cannot award a verified completion.

Creating or changing a content association requires published content access. After content is archived or pack access is revoked, the learner can still read/edit their own private code and investigation text while retaining its existing association. This does not retrieve protected content. A snippet's original associated content version remains recorded when that association is unchanged.

## Focus sessions

`GET /api/workspace/focus-sessions` returns `{items,active,todaySeconds,dayLimitSeconds,timezone,localDate}`. `items` is the most recent 30 owned sessions. `active` is the current session or null. `GET /api/workspace/focus-sessions/{id}` returns one owned record.

Start with `POST /api/workspace/focus-sessions {label?,plannedMinutes,contentId?}`. Label is at most 120 characters; planned duration is 5–120 minutes. New content associations require access. Action endpoints are `POST /api/workspace/focus-sessions/{id}/pause`, `/resume`, `/complete` and `/cancel`. Actions accept no client duration or timestamp as evidence.

| State | Allowed actions |
|---|---|
| `RUNNING` | Pause, complete, cancel |
| `PAUSED` | Resume, complete, cancel |
| `COMPLETED` | Repeated complete returns the same result |
| `CANCELLED` | Repeated cancel returns the same result |

Repeated pause/resume in the same state is also idempotent. Other terminal-state transitions return 409. Sessions older than 24 hours expose `expired:true` and can only be cancelled. A database uniqueness constraint and an account-row transaction lock enforce one running or paused timer per account, including concurrent requests.

The server measures each running interval with its own injected UTC clock; paused intervals add no time. `elapsedSeconds` includes active time up to that response and is capped at six hours of recorded active time. Completion requires at least one measured second. Only an explicit completion credits time, capped by actual measured time, planned duration and the remaining eight-hour allowance for the recorded study date. At most 24 sessions may start per study date. The profile timezone and local study date are snapshotted at start, so changing the profile timezone cannot rewrite an existing record's dates. All event timestamps remain UTC. Cancelled sessions receive zero credit.

Responses include `provenance:"RECORDED_TIMER"`. A timer measures server elapsed intervals; it does not prove attention, learning mastery or passed tests. No focus action changes verified coding progress. Completed durations cannot be edited through this API. Dashboard `focusSecondsToday` counts completed credited seconds for today's local date; historical sessions retain their original date/timezone inputs.

## Subject preferences, export and lifecycle

`GET /api/workspace/pins` returns `{subjects:[...]}`. `PUT` accepts the same shape: an ordered subset of `DSA`, `SQL`, `LESSON`, `DESIGN`, `INCIDENT`, with at most five distinct values. `LESSON` labels the Java/backend subject in the UI. Dashboard `pinnedSubjects` returns the same persisted selection.

`GET /api/export` includes owned workspace records, list entries, snippet tags and focus-session inputs/results. It also selects the new aptitude/community/support records by their owner's account ID; it does not include other learners' private comments or support tickets. New V7 account-owned records cascade on account deletion. Existing account deletion is still a separate release workflow: a future implementation must coordinate all retained learning/payment records and the V8 community/support foreign keys instead of issuing an unreviewed parent-row delete.

Flyway V7 adds only normalized tables and indexes; it creates no synthetic personal activity and does not alter existing progress, notes, code drafts or entitlements. V8 is coordinated separately. Request bodies remain subject to the global 512 KiB limit, field-level Bean Validation, ownership checks, CSRF and bounded request rates. Validation errors return `{message,errors:[{field,message}]}` without echoing private code.

## Verification

Run `cd backend` then `.\mvnw.cmd -B '-Dtest=WorkspaceIntegrationTest' test`. The isolated integration suite covers two-account access boundaries, CSRF, ordered list replacement/rollback, access-revoked resolution, private source/tag preservation, investigation provenance, pins, UTC/timezone boundaries, pause/resume measurements, client-duration rejection, caps, expiry, idempotence, concurrent starts and owned export. It uses a disposable H2 database and an injected clock; PostgreSQL deployment verification remains the container/CI gate.
