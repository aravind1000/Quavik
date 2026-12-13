import assert from "node:assert/strict";

export const KINDS = Object.freeze([
  "DSA",
  "SQL",
  "LESSON",
  "DESIGN",
  "INCIDENT",
]);
export const SEED_IDS = Object.freeze({
  DSA: [
    "dsa-window-sum",
    "dsa-stable-compaction",
    "dsa-rotation-break",
    "dsa-run-encoding",
    "dsa-balanced-fragments",
    "dsa-nearest-repeat",
    "dsa-pair-gap",
    "dsa-first-capacity",
    "dsa-shipping-limit",
    "dsa-bracket-depth",
    "dsa-window-maximum",
    "dsa-next-warmer",
    "dsa-tree-level-totals",
    "dsa-tree-path-budget",
    "dsa-tree-ancestor",
    "dsa-service-reach",
    "dsa-build-order",
    "dsa-grid-islands",
    "dsa-stair-cost",
    "dsa-nonadjacent-pick",
  ],
  SQL: [
    "sql-quiet-customers",
    "sql-paid-totals",
    "sql-busy-days",
    "sql-above-mean",
    "sql-latest-signal",
    "sql-running-revenue",
    "sql-second-band",
    "sql-repeat-customers",
  ],
  LESSON: [
    "lesson-collections",
    "lesson-concurrency",
    "lesson-transactions",
    "lesson-rest",
    "lesson-sql-performance",
    "lesson-caching",
    "lesson-retries",
    "lesson-testing",
  ],
  DESIGN: [
    "design-booking-desk",
    "design-notification-router",
    "design-cache-loader",
    "design-task-planner",
  ],
  INCIDENT: [
    "the-last-seat",
    "the-slow-catalogue",
    "the-half-finished-order",
    "the-stale-profile",
    "the-retry-spiral",
  ],
});

const slug = /^[a-z0-9][a-z0-9-]{1,99}$/;
function object(value, label) {
  assert(
    value !== null && typeof value === "object" && !Array.isArray(value),
    `${label}: expected an object`,
  );
}
function text(value, label, max = 100000, empty = false) {
  assert.equal(typeof value, "string", `${label}: expected a string`);
  assert(
    (empty || value.trim().length > 0) &&
      Buffer.byteLength(value, "utf8") <= max,
    `${label}: text is empty or exceeds ${max} UTF8 bytes`,
  );
  assert(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value),
    `${label}: unsupported control character`,
  );
}
function integer(value, min, max, label) {
  assert(
    Number.isInteger(value) && value >= min && value <= max,
    `${label}: expected an integer from ${min} to ${max}`,
  );
}
function metadata(value, label, maximum) {
  text(value, label, maximum * 4);
  assert(value.length <= maximum, `${label}: exceeds ${maximum} characters`);
}
function strings(value, label, min = 0, max = 100) {
  assert(
    Array.isArray(value) && value.length >= min && value.length <= max,
    `${label}: expected ${min}..${max} entries`,
  );
  for (const entry of value) text(entry, label, 20000);
}
function cases(value, label, minimum) {
  assert(
    Array.isArray(value) && value.length >= minimum && value.length <= 500,
    `${label}: expected ${minimum}..500 cases`,
  );
  const inputs = new Map();
  for (const [index, entry] of value.entries()) {
    object(entry, `${label}[${index}]`);
    text(entry.input, `${label}[${index}].input`, 32768, true);
    text(entry.output, `${label}[${index}].output`, 32768, true);
    assert(
      !inputs.has(entry.input),
      `${label}: duplicate test input${inputs.has(entry.input) && inputs.get(entry.input) !== entry.output ? " with conflicting expected outputs" : ""}`,
    );
    inputs.set(entry.input, entry.output);
    if (entry.explanation !== undefined)
      text(entry.explanation, `${label}[${index}].explanation`, 10000);
    if (entry.label !== undefined)
      text(entry.label, `${label}[${index}].label`, 200);
  }
}

export function validateItem(item) {
  object(item, "content item");
  const id = item.id;
  assert(
    typeof id === "string" && slug.test(id),
    "content id must be a stable lowercase slug of 2..100 characters",
  );
  assert(KINDS.includes(item.kind), `${id}: unsupported kind`);
  for (const [field, maximum] of Object.entries({
    title: 180,
    topic: 80,
    summary: 5000,
    body: 100000,
  }))
    metadata(item[field], `${id}.${field}`, maximum);
  assert(["FREE", "PACK"].includes(item.access), `${id}: invalid access`);
  assert(
    ["Easy", "Medium", "Hard"].includes(item.difficulty),
    `${id}: invalid difficulty`,
  );
  integer(item.version, 1, 100000, `${id}.version`);
  integer(item.minutes, 1, 1440, `${id}.minutes`);
  strings(item.prerequisites, `${id}.prerequisites`, 0, 100);
  assert(
    new Set(item.prerequisites).size === item.prerequisites.length,
    `${id}: duplicate prerequisite`,
  );
  assert(
    item.prerequisites.every((value) => slug.test(value)),
    `${id}: invalid prerequisite ID`,
  );
  strings(item.hints, `${id}.hints`, 0, 30);
  cases(
    item.examples,
    `${id}.examples`,
    ["DSA", "SQL"].includes(item.kind) ? 1 : 0,
  );
  assert(
    Array.isArray(item.checks) && item.checks.length <= 30,
    `${id}.checks: expected an array of at most 30 knowledge checks`,
  );
  for (const check of item.checks) {
    object(check, `${id}.check`);
    text(check.question, `${id}.check.question`, 5000);
    strings(check.options, `${id}.check.options`, 2, 8);
    assert(
      new Set(check.options.map((value) => value.trim().toLowerCase())).size ===
        check.options.length,
      `${id}: duplicate knowledge-check options`,
    );
    integer(check.answer, 0, check.options.length - 1, `${id}.check.answer`);
    text(check.explanation, `${id}.check.explanation`, 10000);
  }
  assert(
    !/lorem ipsum|TODO: write|placeholder solution/iu.test(item.body),
    `${id}: unfinished published body`,
  );
  if (["DSA", "SQL"].includes(item.kind)) {
    for (const field of ["starterCode", "referenceCode", "solution"])
      text(item[field], `${id}.${field}`, 150000);
    assert(
      item.hints.length >= 3,
      `${id}: at least three progressive hints are required`,
    );
  }
  if (item.kind === "SQL") {
    for (const field of ["schema", "sqlDDL"])
      text(item[field], `${id}.${field}`, 100000);
    text(item.sqlSeed, `${id}.sqlSeed`, 100000, true);
    strings(item.resultColumns, `${id}.resultColumns`, 1, 50);
  }
  if (item.kind === "LESSON") {
    assert(
      item.body.includes("Common misconception") && item.checks.length > 0,
      `${id}: lesson needs a common misconception and a knowledge check`,
    );
  }
  if (item.kind === "DESIGN") {
    text(item.solution, `${id}.solution`);
    strings(item.rubric, `${id}.rubric`, 1, 30);
  }
  if (item.kind === "INCIDENT") {
    assert(
      item.hints.length >= 3,
      `${id}: incident needs three progressive hints`,
    );
    strings(item.steps, `${id}.steps`, 9, 9);
    for (const field of [
      "followUp",
      "solution",
      "ticket",
      "overview",
      "symptom",
    ])
      text(item[field], `${id}.${field}`);
    for (const field of ["allowedFiles", "rubric", "questions"])
      strings(item[field], `${id}.${field}`, 1, 50);
    for (const file of item.allowedFiles)
      assert(
        /^src\/main\/java\/(?:[A-Za-z_$][\w$]*\/)*[A-Za-z_$][\w$]*\.java$/.test(
          file,
        ),
        `${id}: permitted source must be a safe Java path`,
      );
    assert(
      Array.isArray(item.evidence) &&
        item.evidence.length > 0 &&
        item.evidence.length <= 50,
      `${id}: scenario evidence is required`,
    );
    for (const entry of item.evidence) {
      object(entry, `${id}.evidence`);
      text(entry.label, `${id}.evidence.label`, 1000);
      text(entry.text, `${id}.evidence.text`, 32768);
    }
  }
  return item;
}

export function validateCatalogue(catalogue, roadmap) {
  object(catalogue, "catalogue");
  assert.equal(catalogue.version, 1, "Unsupported catalogue schema");
  assert(
    Array.isArray(catalogue.items) &&
      catalogue.items.length > 0 &&
      catalogue.items.length <= 10000,
    "Catalogue must contain 1..10000 items",
  );
  const byId = new Map(),
    counts = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const item of catalogue.items) {
    validateItem(item);
    assert(!byId.has(item.id), `Duplicate content ID ${item.id}`);
    byId.set(item.id, item);
    counts[item.kind]++;
  }
  for (const item of catalogue.items)
    for (const prerequisite of item.prerequisites)
      assert(
        byId.has(prerequisite),
        `${item.id}: missing prerequisite ${prerequisite}`,
      );
  const visiting = new Set(),
    visited = new Set();
  function visit(id) {
    assert(!visiting.has(id), `Prerequisite cycle ${id}`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const prerequisite of byId.get(id).prerequisites) visit(prerequisite);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) visit(id);
  if (roadmap !== undefined) {
    object(roadmap, "roadmap");
    assert(
      typeof roadmap.id === "string" && slug.test(roadmap.id),
      "Roadmap needs a stable ID",
    );
    // Existing database exports omit a roadmap schema version; their shape is version 1.
    integer(
      Object.hasOwn(roadmap, "version") ? roadmap.version : 1,
      1,
      100000,
      "roadmap.version",
    );
    text(roadmap.title, "roadmap.title", 500);
    text(roadmap.summary, "roadmap.summary", 10000);
    assert(
      Array.isArray(roadmap.sections) &&
        roadmap.sections.length > 0 &&
        roadmap.sections.length <= 1000,
      "Roadmap sections must be a nonempty array",
    );
    const sections = new Set(),
      routed = new Set();
    for (const section of roadmap.sections) {
      object(section, "roadmap section");
      assert(
        typeof section.id === "string" &&
          /^[A-Za-z0-9_-]{1,100}$/.test(section.id) &&
          !sections.has(section.id),
        "Roadmap section IDs must be valid and unique",
      );
      sections.add(section.id);
      text(section.title, "roadmap section title", 500);
      strings(section.items, `roadmap section ${section.id}`, 0, 10000);
      for (const id of section.items) {
        assert(byId.has(id), `Unknown roadmap content ${id}`);
        assert(!routed.has(id), `Duplicate roadmap content ${id}`);
        routed.add(id);
      }
    }
    assert(
      routed.size === byId.size,
      `Roadmap must cover every catalogue ID exactly once (${routed.size}/${byId.size})`,
    );
  }
  return { counts, total: byId.size };
}

export function validateSeedQuality(catalogue) {
  const byId = new Map(catalogue.items.map((item) => [item.id, item]));
  for (const [kind, ids] of Object.entries(SEED_IDS))
    for (const id of ids)
      assert(
        byId.get(id)?.kind === kind,
        `Original ${kind} seed missing: ${id}`,
      );
}

export function validateDsaEvaluator(item, manifest) {
  object(manifest, `${item.id} evaluator`);
  assert.equal(
    manifest.contentId,
    item.id,
    `${item.id}: evaluator contentId mismatch`,
  );
  assert.equal(
    manifest.version,
    item.version,
    `${item.id}: evaluator version mismatch`,
  );
  cases(manifest.cases, `${item.id}.evaluator.cases`, 5);
  const expected = new Map(
    manifest.cases.map((entry) => [entry.input, entry.output]),
  );
  for (const example of item.examples)
    if (expected.has(example.input))
      assert.equal(
        example.output,
        expected.get(example.input),
        `${item.id}: public example conflicts with evaluator`,
      );
  return manifest.cases;
}

export function validateSqlEvaluator(item, manifest) {
  object(manifest, `${item.id} SQL evaluator`);
  assert.equal(
    manifest.contentId,
    item.id,
    `${item.id}: SQL evaluator contentId mismatch`,
  );
  assert.equal(
    manifest.version,
    item.version,
    `${item.id}: SQL evaluator version mismatch`,
  );
  strings(manifest.columns, `${item.id}.columns`, 1, 50);
  assert.deepEqual(
    manifest.columns,
    item.resultColumns,
    `${item.id}: SQL result column mismatch`,
  );
  const checkRows = (rows, label) => {
    assert(
      Array.isArray(rows) && rows.length <= 10000,
      `${label}: invalid rows`,
    );
    for (const row of rows) {
      assert(
        Array.isArray(row) && row.length === manifest.columns.length,
        `${label}: incorrect row width`,
      );
      for (const cell of row)
        assert(
          cell === null ||
            typeof cell === "string" ||
            (typeof cell === "number" && Number.isFinite(cell)),
          `${label}: invalid cell type`,
        );
    }
  };
  checkRows(manifest.rows, `${item.id}.rows`);
  let visible;
  try {
    visible = JSON.parse(item.examples[0].output);
  } catch {
    assert.fail(`${item.id}: SQL example output must be a JSON row matrix`);
  }
  checkRows(visible, `${item.id}.visible rows`);
  assert.deepEqual(
    manifest.rows,
    visible,
    `${item.id}: visible SQL example conflicts with evaluator rows`,
  );
  assert(
    Array.isArray(manifest.cases) &&
      manifest.cases.length >= 2 &&
      manifest.cases.length <= 100,
    `${item.id}: representative SQL fixtures are required`,
  );
  for (const fixture of manifest.cases) {
    object(fixture, `${item.id}.fixture`);
    text(fixture.seed, `${item.id}.fixture.seed`, 100000, true);
    checkRows(fixture.rows, `${item.id}.fixture.rows`);
  }
  const fixtures = [...manifest.cases];
  if (
    !fixtures.some(
      (fixture) =>
        fixture.seed === item.sqlSeed &&
        JSON.stringify(fixture.rows) === JSON.stringify(visible),
    )
  )
    fixtures.push({ seed: item.sqlSeed, rows: visible });
  return fixtures;
}
