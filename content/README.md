# Original learning catalogue

All seed wording, exercises, hints, worked answers, tests and synthetic scenarios in this directory were authored for Quavik. No affiliation with TakeUForward or employer material is implied. External official documentation is attributed in `SOURCES.md` as implementation references, not copied lesson text.

`catalogue.json` is the version-controlled import artifact: 20 DSA, 8 SQL, 8 Java/backend lessons, 4 low-level design prompts and 5 incident packs. `roadmap.json` covers each stable content ID once. The 4 design references are examples with a transparent self-review rubric. They have no deterministic grade.

Run from the repository root:

```powershell
node content/seed.mjs
node content/validate.mjs --schema-only
node content/validate.mjs
```

Seeding regenerates the same stable ID/version content. The backend's import uses that composite identity and does not duplicate entries on restart. It preserves an already imported immutable version; bump the version deliberately for a content revision instead of mutating historical evidence. Admin drafts and publication state belong to the backend database. Regeneration is an authoring command, not a request to overwrite admin changes.

Validation checks required metadata, exact catalogue counts, unique stable IDs, prerequisite existence/cycles and roadmap coverage. It compiles all 20 trusted Java reference solutions together and runs 121 representative evaluator and visible-example cases. SQL reference checks run 29 fixture cases, including empty tables, cancellation filters, equal amounts, date grouping and timestamp/salary ties, in disposable H2 databases in PostgreSQL compatibility mode when the backend's pinned H2 JAR is resolved; this is explicitly not PostgreSQL verification. No submitted learner query or source is executed by this authoring validator.

The full validator resolves the exact H2 runtime declared by `com.h2database:h2:jar:<version>:runtime` in `backend/dependency-lock.txt`, using `backend/.m2`. It never chooses the first cached JAR. When using another Maven cache, set `H2_JAR` to the explicit trusted runtime path. Missing/ambiguous lock entries or a missing runtime report `BLOCKED` and fail with a nonzero exit code; they cannot become a successful full validation. `node content/h2-runtime.mjs` checks runtime resolution alone. `--schema-only` intentionally checks content structure without claiming Java/SQL runtime validation.

Every DSA entry uses `public class Solution { public static String solve(String input) }`. Each statement declares the complete text grammar, constraints and output. Only Java 21 is supported. Hidden evaluator cases are in `evaluators/dsa`, outside the public catalogue. They are copied to the private runner bundle by root tooling. `referenceCode`, `solution` and knowledge-check answer indices are protected authoring data and must never be served in public catalogue DTOs. SQL reference queries and evaluator expected rows are likewise authoring data; displayed sample rows remain public synthetic teaching fixtures.

Knowledge checks test an explicit conceptual claim. Reading, self-marking, passing a check, local self-report and trusted coding acceptance are distinct provenance. The app must not turn a successful sample run or uploaded report into a verified result. Without an isolated trusted worker, hosted Java/SQL/lab execution stays unavailable.

Source generator files `author.mjs`, `seed.mjs` and `incidents.mjs` make reviewed catalogue edits repeatable. Exercise tests are not stored in a client bundle. Never serve this directory directly with a web server.

## Original aptitude bank

`aptitude.json` is a separate, hand-authored version-1 bank of 18 multiple-choice questions: six each in QUANTITATIVE, LOGICAL and VERBAL. It does not change the 45-item learning catalogue or its seed generator. The backend reads this file beside the configured catalogue path. Question IDs and versions are stable; attempt history records the version used. This small practice bank is not a timed mock curriculum or a calibrated proficiency measure.

```powershell
node content/validate-aptitude.mjs
```

The dependency-free validator enforces exact fields/counts, unique IDs/prompts/options, four choices, valid answer indices, complete explanations and six items per domain. It independently recomputes arithmetic (including fractions, weighted rates and without-replacement probability), enumerates logic cases, checks six editorially reviewed verbal answers, and rejects nine deliberately malformed schema/answer-key mutations. Wording explicitly defines remaining-versus-original fractions, strictly-later schedule times, the truth conditions of displays, existence in syllogisms, sequence rules and actor/order in revisions. These remove common boundary ambiguities; they do not establish exam psychometrics.

Answer indices and explanations remain server-held until a learner checks an answer. Never copy the bank into the frontend bundle or expose it as a static download. A saved practice result is an account-owned aptitude attempt, not trusted code execution or interview certification.
