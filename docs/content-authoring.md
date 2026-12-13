# Original content and release workflow

All seed explanations, exercises, fixtures, tests and fictional incidents are original project content. No employer code/data, internal incident, paid learning material, testimonials or hiring statistics are included. External resources are attributed links. The selected product name/domain/trademark availability is unverified.

## Source and schema

`content/catalogue.json` is the version-controlled import source. `content/` authoring scripts generate deterministic seed files; see content/README.md for exact validators. Common fields: stable slug `id`, positive integer `version`, kind DSA/SQL/LESSON/DESIGN/INCIDENT, title/topic/difficulty, positive estimated minutes, access FREE/PACK, summary/body, prerequisite IDs. Kind-specific fields describe starter code, public examples, checks, hints, schema/fixtures, rubric, allowed lab files and follow-ups. Reviewed solution/reference code and knowledge-check answers are protected fields, not listing data.

Hidden DSA manifests live in `content/evaluators/dsa`, outside the public catalogue API. Do not serve that directory statically. `node runner/prepare-evaluators.mjs` creates private worker manifests from a trusted content release; it is a maintainer operation. Original reference compilation runs only trusted repository content, never learner source.

Stable IDs identify saved work. Increment `version` for substantive changes. Never edit deployed historical versions in the database; importer keys on ID/version and skips existing versions. Archive rather than delete content referenced by learning evidence. Attempts retain content version and provenance; code drafts/progress record version. Display a version change and keep the prior submission available rather than claiming a new version was passed.

## Before publication

1. Write a precise original task with consistent constraints, examples, duplicate/order semantics and Java-only signature where applicable.
2. Add a maintained reference and normal, boundary and adversarial tests. Compile and execute all authored references with `node content/validate.mjs` (the script may accept additional options; see its help/README).
3. For SQL, supply synthetic schema/rows and deterministic result semantics. Hosted SQL evaluation is unavailable; a published task must not imply an application-database query sandbox exists.
4. For a lesson, include explanation, code example, misconception, knowledge check and related exercises. A reading mark, self-completion, check pass and trusted coding pass are separate records.
5. For design, include requirements, tradeoffs and an example answer with a transparent self-review rubric. There is no deterministic design grade.
6. For incidents, preserve a passing build with an intentionally failing acceptance baseline, immutable evaluator tests, reference fix, three progressive hints, permitted source files, setup, synthetic evidence and a meaningful follow-up. Test both the failing baseline and passing reference. Explain at least two valid approaches where reasonable.

Admin changes persist as new draft versions while the previous published version stays available. Preview and validate before publishing; publication atomically advances the live pointer, and archive removes catalogue discovery. Incident publication requires complete authored fields and matching versioned starter/reference bundles. Audit records identify the acting administrator and action. Structural validation is not proof that an arbitrary new reference compiles: run the maintainer verification suite before publishing new coding content. The API has no arbitrary-code admin endpoint.

## Learning evidence

Download starter projects for local practice. Optional uploaded summaries are SELF_REPORTED and never create verified acceptance. Maintainer reference regressions are evidence about seed quality, not a learner's skill. Only a trusted isolated evaluator can create VERIFIED results after recording test and runner versions/time. That route is unavailable until a capable secure worker is deployed.

Progressive hints are served through access-checked endpoints and their use is persisted for authenticated learners. Solutions and reference project downloads require the corresponding backend entitlement; never place paid reference archives in the frontend bundle or public asset directory. Visitors may try the first free incident, then explicitly attach session-local work to an account.

Portfolio output uses a share-safe authored incident summary, learner explanation, bounded patch summary and explicit provenance/limitations. It must not serialize entire content payloads, raw uploaded archives, personal notes, hidden evaluators or paid solution code. Review before explicit publication; revoke rotates/removes public access.

Run `node labs/verify-approaches.mjs` after the main lab regressions. It applies the supplied CachePut and TransactionTemplate alternatives to isolated trusted projects, verifies unchanged evaluator hashes and only permitted source replacement, and checks the same observable acceptance criteria. Tests must permit the stated valid strategies while continuing to expose the intended baseline bug; an annotation choice or exact cache reload strategy is not itself an acceptance requirement.
