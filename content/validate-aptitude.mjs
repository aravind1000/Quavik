import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sections = ["QUANTITATIVE", "LOGICAL", "VERBAL"];
const fields = [
  "id",
  "version",
  "title",
  "section",
  "difficulty",
  "minutes",
  "topic",
  "prompt",
  "options",
  "answer",
  "explanation",
];

function exactKeys(object, allowed, label) {
  assert(
    object !== null && typeof object === "object" && !Array.isArray(object),
    `${label}: expected object`,
  );
  assert.deepEqual(
    Object.keys(object).sort(),
    [...allowed].sort(),
    `${label}: missing or unsupported fields`,
  );
}
function boundedText(value, min, max, label) {
  assert.equal(typeof value, "string", `${label}: expected string`);
  assert(
    value.length >= min && value.length <= max && value === value.trim(),
    `${label}: invalid length or surrounding whitespace`,
  );
  assert(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value),
    `${label}: control character`,
  );
}

export function validateBank(bank) {
  exactKeys(bank, ["version", "items"], "bank");
  assert.equal(bank.version, 1, "bank: version must be 1");
  assert(Array.isArray(bank.items), "bank: items must be an array");
  assert.equal(
    bank.items.length,
    72,
    "bank: expected exactly 72 original starter questions",
  );
  const ids = new Set();
  const prompts = new Set();
  for (const item of bank.items) {
    exactKeys(item, fields, item?.id ?? "question");
    boundedText(item.id, 8, 100, "id");
    assert(
      /^aptitude-(quant|logic|verbal)-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(item.id),
      `${item.id}: invalid stable ID`,
    );
    assert(!ids.has(item.id), `${item.id}: duplicate ID`);
    ids.add(item.id);
    assert.equal(
      item.version,
      1,
      `${item.id}: initial immutable version must be 1`,
    );
    assert(sections.includes(item.section), `${item.id}: unsupported section`);
    const prefix = {
      QUANTITATIVE: "quant",
      LOGICAL: "logic",
      VERBAL: "verbal",
    }[item.section];
    assert(
      item.id.startsWith(`aptitude-${prefix}-`),
      `${item.id}: ID/section mismatch`,
    );
    assert(
      ["Easy", "Medium"].includes(item.difficulty),
      `${item.id}: unsupported difficulty`,
    );
    assert(
      Number.isInteger(item.minutes) && item.minutes >= 2 && item.minutes <= 3,
      `${item.id}: starter estimates must be two or three minutes`,
    );
    boundedText(item.title, 8, 160, `${item.id}: title`);
    boundedText(item.topic, 3, 80, `${item.id}: topic`);
    boundedText(item.prompt, 60, 2000, `${item.id}: prompt`);
    assert(
      !prompts.has(item.prompt.toLowerCase()),
      `${item.id}: duplicate prompt`,
    );
    prompts.add(item.prompt.toLowerCase());
    assert(
      Array.isArray(item.options) && item.options.length === 4,
      `${item.id}: expected four options`,
    );
    for (const option of item.options)
      boundedText(option, 1, 300, `${item.id}: option`);
    assert.equal(
      new Set(item.options.map((option) => option.toLowerCase())).size,
      4,
      `${item.id}: duplicate options`,
    );
    assert(
      Number.isInteger(item.answer) && item.answer >= 0 && item.answer < 4,
      `${item.id}: answer must be an index 0..3`,
    );
    boundedText(item.explanation, 100, 2000, `${item.id}: explanation`);
    assert(
      !/lorem ipsum|TODO|placeholder|coming soon/iu.test(
        `${item.prompt} ${item.explanation}`,
      ),
      `${item.id}: unfinished content`,
    );
  }
  for (const section of sections)
    assert.equal(
      bank.items.filter((item) => item.section === section).length,
      24,
      `${section}: expected 24 questions`,
    );
  assert.equal(
    createHash("sha256")
      .update(JSON.stringify(bank.items.slice(0, 18)))
      .digest("hex"),
    "a13f27099ed1c84bd8bbc043c6e0528d5c6614f8d7ec6674548e528a485f321c",
    "The original 18 immutable question objects must be preserved",
  );
  return bank;
}

export function validateTracks(manifest, bank) {
  exactKeys(manifest, ["version", "topics"], "tracks");
  assert.equal(
    manifest.version,
    1,
    "tracks: immutable starter manifest version must be 1",
  );
  assert(
    Array.isArray(manifest.topics) && manifest.topics.length === 9,
    "tracks: expected nine topics",
  );
  const questions = new Map(bank.items.map((item) => [item.id, item]));
  const topicIds = new Set(),
    setIds = new Set(),
    assigned = new Set();
  for (const topic of manifest.topics) {
    exactKeys(
      topic,
      [
        "id",
        "section",
        "title",
        "summary",
        "resourceMarkdown",
        "practiceSets",
        "mockSets",
      ],
      topic?.id ?? "topic",
    );
    boundedText(topic.id, 10, 100, "topic ID");
    assert(sections.includes(topic.section), `${topic.id}: invalid section`);
    assert(
      topic.id.startsWith(topic.section.toLowerCase() + "-") &&
        /^[a-z]+-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(topic.id),
      `${topic.id}: invalid topic ID/section`,
    );
    assert(!topicIds.has(topic.id), `${topic.id}: duplicate topic ID`);
    topicIds.add(topic.id);
    boundedText(topic.title, 8, 160, `${topic.id}: title`);
    boundedText(topic.summary, 40, 1200, `${topic.id}: summary`);
    boundedText(
      topic.resourceMarkdown,
      300,
      20000,
      `${topic.id}: authored resource`,
    );
    assert(
      !/lorem ipsum|TODO|placeholder|coming soon|<script|javascript:/iu.test(
        topic.resourceMarkdown,
      ),
      `${topic.id}: unfinished or unsafe resource`,
    );
    assert(
      /worked example/iu.test(topic.resourceMarkdown) &&
        /common misconception/iu.test(topic.resourceMarkdown),
      `${topic.id}: include a worked example and misconception`,
    );
    assert(
      /mock/iu.test(topic.resourceMarkdown) &&
        /reuse/iu.test(topic.resourceMarkdown),
      `${topic.id}: explain rehearsal pool reuse`,
    );
    assert(
      Array.isArray(topic.practiceSets) && topic.practiceSets.length === 4,
      `${topic.id}: expected four practice sets`,
    );
    assert(
      Array.isArray(topic.mockSets) && topic.mockSets.length === 2,
      `${topic.id}: expected two mock sets`,
    );
    const pool = [];
    for (const [mode, sets, size] of [
      ["practice", topic.practiceSets, 2],
      ["mock", topic.mockSets, 4],
    ]) {
      for (const [index, set] of sets.entries()) {
        exactKeys(set, ["id", "title", "questionIds"], set?.id ?? "set");
        assert.equal(
          set.id,
          `${topic.id}-${mode}-${index + 1}`,
          `${topic.id}: stable set ID/order`,
        );
        assert(!setIds.has(set.id), `${set.id}: duplicate set ID`);
        setIds.add(set.id);
        boundedText(set.title, 8, 160, `${set.id}: title`);
        assert(
          Array.isArray(set.questionIds) &&
            set.questionIds.length === size &&
            new Set(set.questionIds).size === size,
          `${set.id}: expected ${size} distinct questions`,
        );
        for (const id of set.questionIds) {
          assert.equal(
            typeof id,
            "string",
            `${set.id}: question ID must be text`,
          );
          const question = questions.get(id);
          assert(
            question && question.version === manifest.version,
            `${set.id}: unknown or unpinned question ${id}`,
          );
          assert.equal(
            question.section,
            topic.section,
            `${set.id}: question belongs to another section`,
          );
        }
        if (mode === "practice") pool.push(...set.questionIds);
      }
    }
    assert.equal(
      new Set(pool).size,
      8,
      `${topic.id}: practice sets must partition eight questions`,
    );
    for (const id of pool) {
      assert(
        !assigned.has(id),
        `${topic.id}: question appears in multiple topics`,
      );
      assigned.add(id);
    }
    for (const [index, set] of topic.mockSets.entries())
      assert.deepEqual(
        set.questionIds,
        pool.slice(index * 4, index * 4 + 4),
        `${set.id}: mock must rehearse the stated first/last practice half`,
      );
  }
  for (const section of sections)
    assert.equal(
      manifest.topics.filter((topic) => topic.section === section).length,
      3,
      `${section}: expected three broad topics`,
    );
  assert.deepEqual(
    [...assigned].sort(),
    [...questions.keys()].sort(),
    "Every question must belong to exactly one topic practice pool",
  );
  return manifest;
}

function permutations(values) {
  if (values.length === 0) return [[]];
  return values.flatMap((value, index) =>
    permutations(values.filter((_, other) => other !== index)).map((tail) => [
      value,
      ...tail,
    ]),
  );
}

export function verifyAnswers(bank) {
  const byId = new Map(bank.items.map((item) => [item.id, item]));
  const reviewed = new Set();
  const answer = (suffix, expected) => {
    const item = byId.get(`aptitude-${suffix}`);
    assert(item, `answer review missing question ${suffix}`);
    assert.equal(
      item.options[item.answer],
      expected,
      `${item.id}: answer does not match independently derived result`,
    );
    reviewed.add(item.id);
  };
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const unfinished = 45 - (45 * 2) / 5;
  answer("quant-fractional-queue", String(unfinished - unfinished / 3));
  answer("quant-weighted-latency", `${(6 * 80 + 4 * 130) / 10} ms`);
  answer(
    "quant-capacity-changes",
    `${(((120 * 125) / 100) * 80) / 100} requests per minute`,
  );
  answer("quant-parallel-work", `${(18 * 30) / (18 + 30)} minutes`);
  const tokens = ["R1", "R2", "R3", "B1", "B2"];
  const pairs = tokens.flatMap((left, i) =>
    tokens.slice(i + 1).map((right) => [left, right]),
  );
  const mixed = pairs.filter(([left, right]) => left[0] !== right[0]).length;
  const divisor = gcd(mixed, pairs.length);
  answer("quant-two-colours", `${mixed / divisor}/${pairs.length / divisor}`);
  answer("quant-job-alignment", `09:${(6 * 8) / gcd(6, 8)}`);

  const order = permutations(["Yellow", "Red", "Blue", "Green"]).filter(
    (p) =>
      p.indexOf("Yellow") < p.indexOf("Red") &&
      p.indexOf("Red") < p.indexOf("Blue") &&
      p.indexOf("Blue") < p.indexOf("Green"),
  );
  assert.equal(order.length, 1, "release order must have one solution");
  answer("logic-release-order", order[0].join(", "));
  // A minimal witness for the premises also disproves the two unjustified universal conclusions.
  const people = [
    { engineer: true, maintainer: true, reviewer: true },
    { engineer: true, maintainer: false, reviewer: false },
    { engineer: false, maintainer: false, reviewer: true },
  ];
  assert(
    people.some((p) => p.engineer && p.maintainer) &&
      people.every((p) => !p.maintainer || p.reviewer),
  );
  assert(people.some((p) => p.engineer && p.reviewer));
  answer("logic-reviewers", "Some engineers can review cache changes.");
  const faults = ["A", "B", "C"].filter(
    (fault) =>
      [fault === "B", fault !== "B", fault === "A"].filter(Boolean).length ===
      2,
  );
  assert.deepEqual(faults, ["A"]);
  answer("logic-sensor-statements", faults[0]);
  const configurations = Array.from({ length: 16 }, (_, bits) => ({
    a: !!(bits & 1),
    b: !!(bits & 2),
    c: !!(bits & 4),
    d: !!(bits & 8),
  })).filter(({ a, b, c, d }) => a !== b && (!b || c) && !(c && d) && d);
  assert.equal(
    configurations.length,
    1,
    "feature constraints must be satisfiable with D enabled",
  );
  assert(configurations.every(({ a, b, c }) => a && !b && !c));
  answer("logic-feature-flags", "A is enabled and B is disabled.");
  const schedules = permutations(["Config", "Database", "API", "UI"]).filter(
    (p) =>
      p.indexOf("Config") < p.indexOf("API") &&
      p.indexOf("Database") < p.indexOf("API") &&
      p.indexOf("API") < p.indexOf("UI"),
  );
  assert.equal(schedules.length, 2);
  assert(
    schedules.some((p) => p[0] === "Config") &&
      schedules.some((p) => p[0] === "Database"),
  );
  answer(
    "logic-build-dependencies",
    "API starts only after both Config and Database finish.",
  );
  let term = 2;
  for (let index = 1; index < 5; index++) term = 2 * term + 1;
  answer("logic-explicit-sequence", String(term));

  // Editorial answer review: main subject, contextual meaning, actor/order,
  // passage-supported inference, base-form coordination, and evidence/uncertainty.
  const reviewedVerbal = {
    "verbal-subject-agreement": "The list of failed builds is on the desk.",
    "verbal-concise-definition":
      "Use few words while retaining the necessary information.",
    "verbal-preserve-actor":
      "After reviewing Omar's change, Leah added a test.",
    "verbal-reading-inference":
      "Caching can improve read latency while introducing a freshness concern.",
    "verbal-parallel-actions":
      "validate input, persist the change, and publish an event.",
    "verbal-evidence-update":
      "Three requests timed out. The cause is still under investigation.",
  };
  for (const [id, text] of Object.entries(reviewedVerbal)) answer(id, text);

  const fraction = (numerator, denominator) => {
    const divisor = gcd(numerator, denominator);
    return `${numerator / divisor}/${denominator / divisor}`;
  };
  // New quantitative keys are derived from the stated quantities/sample spaces,
  // rather than from the selected option index.
  answer("quant-ratio-sharing", String((72 * 3) / (5 + 3)));
  answer("quant-worker-scaling", `${(6 * 20) / 10} minutes`);
  answer(
    "quant-unit-throughput",
    `${((1500 / 3.75) * 120).toLocaleString("en-US")} bytes`,
  );
  answer("quant-reverse-percentage", `${(85 * 100) / 85} credits`);
  answer("quant-equal-packets", String(gcd(84, 126)));
  answer("quant-remainder-adjustment", String((9 - (137 % 9)) % 9));
  answer(
    "quant-positive-divisors",
    String(
      Array.from({ length: 72 }, (_, i) => i + 1).filter((n) => 72 % n === 0)
        .length,
    ),
  );
  const modular = new Set(
    Array.from({ length: 9 }, (_, i) => i - 4).map(
      (k) => (((3 * (7 * k + 4) + 2) % 7) + 7) % 7,
    ),
  );
  assert.deepEqual([...modular], [0]);
  answer("quant-modular-expression", String([...modular][0]));
  const factorialZeros = (n) => {
    let total = 0;
    for (let factor = 5; factor <= n; factor *= 5)
      total += Math.floor(n / factor);
    return total;
  };
  assert.equal(factorialZeros(0), 0);
  assert.equal(factorialZeros(25), 6);
  answer("quant-factorial-zeros", String(factorialZeros(18)));
  const parityCases = [-5, -3, -1, 1, 3, 5].flatMap((p) =>
    [-4, -2, 0, 2, 4].map((q) => [p, q]),
  );
  const parityExpressions = [
    (p, q) => p + q,
    (p, q) => p * q,
    (p, q) => p * p + q * q + 1,
    (p, q) => p + q + 1,
  ];
  assert.deepEqual(
    parityExpressions.map((expression) =>
      parityCases.every(([p, q]) => Math.abs(expression(p, q) % 2) === 1),
    ),
    [true, false, false, false],
  );
  answer("quant-parity-expression", "p + q");
  answer(
    "quant-two-remainders",
    String(
      Array.from({ length: 100 }, (_, i) => i + 1).find(
        (n) => n % 5 === 2 && n % 3 === 1,
      ),
    ),
  );
  const stubOutcomes = Array.from({ length: 5 }, (_, a) =>
    Array.from({ length: 4 }, (_, b) => [a === 0, b === 0]),
  ).flat();
  answer(
    "quant-independent-failures",
    fraction(
      stubOutcomes.filter(([a, b]) => a !== b).length,
      stubOutcomes.length,
    ),
  );
  answer(
    "quant-at-least-one",
    fraction(
      Array.from({ length: 8 }, (_, bits) => bits).filter((bits) => bits !== 0)
        .length,
      8,
    ),
  );
  const sixTokens = Array.from({ length: 6 }, (_, i) => i);
  const draws = sixTokens.flatMap((left, i) =>
    sixTokens.slice(i + 1).map((right) => [left, right]),
  );
  answer(
    "quant-both-good",
    fraction(
      draws.filter(([left, right]) => left < 4 && right < 4).length,
      draws.length,
    ),
  );
  const conditioned = Array.from({ length: 12 }, (_, i) => i + 1).filter(
    (n) => n % 3 === 0,
  );
  answer(
    "quant-conditional-even",
    fraction(conditioned.filter((n) => n % 2 === 0).length, conditioned.length),
  );
  const jobOrders = permutations(["L1", "L2", "S1", "S2"]);
  answer(
    "quant-first-two-long",
    fraction(
      jobOrders.filter((p) => p[0][0] === "L" && p[1][0] === "L").length,
      jobOrders.length,
    ),
  );
  const choose = (n, k) => {
    let value = 1;
    for (let i = 1; i <= k; i++) value = (value * (n - i + 1)) / i;
    return value;
  };
  const expectedNumerator = Array.from(
    { length: 9 },
    (_, failures) => failures * choose(8, failures) * 3 ** (8 - failures),
  ).reduce((a, b) => a + b, 0);
  answer("quant-expected-failures", String(expectedNumerator / 4 ** 8));
  const replaceTokens = ["G", "S", "S", "S"];
  const replacementDraws = replaceTokens.flatMap((left) =>
    replaceTokens.map((right) => [left, right]),
  );
  answer(
    "quant-replacement-colours",
    fraction(
      replacementDraws.filter(([a, b]) => a === b).length,
      replacementDraws.length,
    ),
  );

  // Small exhaustive models cover ordering and Boolean alternatives. The
  // existence argument in deduction-witness also has a direct authored proof.
  answer("logic-earliest-finish", `${Math.max(2, 2) + 3 + 1} minutes`);
  const partialOrders = permutations(["P", "Q", "R", "S"]).filter(
    (p) =>
      p.indexOf("P") < p.indexOf("R") &&
      p.indexOf("Q") < p.indexOf("R") &&
      p.indexOf("R") < p.indexOf("S"),
  );
  const listedOrders = byId
    .get("aptitude-logic-valid-partial-order")
    .options.filter((option) =>
      partialOrders.some((p) => p.join(", ") === option),
    );
  assert.equal(listedOrders.length, 1);
  answer("logic-valid-partial-order", listedOrders[0]);
  const fiveOrders = permutations(["A", "B", "C", "D", "E"]).filter(
    (p) => p[0] === "A" && p[4] === "E" && p.indexOf("B") < p.indexOf("C"),
  );
  assert.equal(fiveOrders.length, 3);
  assert.deepEqual(
    [
      (p) => p[1] === "B",
      (p) => p[2] === "C",
      (p) => p[3] === "D",
      (p) => p[3] !== "B",
    ].map((claim) => fiveOrders.every(claim)),
    [false, false, false, true],
  );
  answer("logic-forced-position", "B cannot be fourth.");
  const abcd = permutations(["A", "B", "C", "D"]);
  answer(
    "logic-count-valid-orders",
    String(
      abcd.filter(
        (p) =>
          p.indexOf("A") < p.indexOf("C") &&
          p.indexOf("B") < p.indexOf("C") &&
          p.indexOf("C") < p.indexOf("D"),
      ).length,
    ),
  );
  const abc = permutations(["A", "B", "C"]);
  assert.equal(
    abc.filter(
      (p) =>
        p.indexOf("A") < p.indexOf("B") &&
        p.indexOf("B") < p.indexOf("C") &&
        p.indexOf("C") < p.indexOf("A"),
    ).length,
    0,
  );
  assert.equal(
    abc.filter(
      (p) => p.indexOf("A") < p.indexOf("B") && p.indexOf("B") < p.indexOf("C"),
    ).length,
    1,
  );
  answer("logic-remove-cycle", "Remove the rule C before A.");
  const adjacent = abcd.filter(
    (p) =>
      p[0] === "C" && p[3] === "D" && p.indexOf("B") === p.indexOf("A") + 1,
  );
  assert.equal(adjacent.length, 1);
  answer("logic-adjacent-slots", String(adjacent[0].indexOf("B") + 1));
  const boolPairs = [false, true].flatMap((a) =>
    [false, true].map((b) => [a, b]),
  );
  const signedModels = boolPairs.filter(
    ([accepted, signed]) => (!accepted || signed) && signed,
  );
  assert(signedModels.some(([a]) => a) && signedModels.some(([a]) => !a));
  answer(
    "logic-necessary-condition",
    "The premises do not determine whether K is accepted.",
  );
  assert(
    boolPairs
      .filter(([sent, enabled]) => (!sent || enabled) && !enabled)
      .every(([sent]) => !sent),
  );
  answer("logic-contrapositive-alert", "The alert was not sent.");
  assert(boolPairs.filter(([p, q]) => p !== q && !q).every(([p]) => p));
  answer("logic-exclusive-choice", "P is true.");
  const suiteModels = [];
  for (let critical = 1; critical < 8; critical++)
    for (let automated = 0; automated < 8; automated++)
      for (let manual = 0; manual < 8; manual++) {
        if ((critical & ~automated) === 0 && (manual & automated) === 0)
          suiteModels.push({ critical, automated, manual });
      }
  assert(suiteModels.length > 0);
  assert.deepEqual(
    [
      ({ critical, automated }) => (automated & ~critical) === 0,
      ({ critical, manual }) => (manual & critical) !== 0,
      ({ automated }) => automated === 0,
      ({ automated, manual }) => (automated & ~manual) !== 0,
    ].map((claim) => suiteModels.every(claim)),
    [false, false, false, true],
  );
  answer("logic-deduction-witness", "Some automated suite is not manual.");
  const invalidFlags = boolPairs.filter(
    ([a, b]) => [a, b, !a && !b].filter(Boolean).length !== 1,
  );
  assert.deepEqual(invalidFlags, [[true, true]]);
  answer("logic-single-true-configuration", "A enabled, B enabled.");
  let alternating = 3;
  for (let transition = 0; transition < 5; transition++)
    alternating = transition % 2 === 0 ? alternating + 4 : alternating * 2;
  answer("logic-alternating-operations", String(alternating));
  const recurrence = [1, 3];
  while (recurrence.length < 6)
    recurrence.push(recurrence.at(-1) + recurrence.at(-2));
  answer("logic-two-term-recurrence", String(recurrence[5]));
  answer("logic-arithmetic-index", String(5 + (8 - 1) * 3));
  answer("logic-repeated-halving", String(96 / 2 ** (5 - 1)));
  answer("logic-formula-index", String(5 * (5 + 1)));
  let growing = 2;
  for (let n = 1; n < 5; n++) growing += n + 1;
  answer("logic-growing-increments", String(growing));
  answer(
    "logic-four-step-cycle",
    ["North", "East", "South", "West"][(14 - 1) % 4],
  );

  // These are authored editorial judgments, not an automated English grader.
  // Review checked agreement, stated time, modifiers, scope, actors, branches,
  // measured units and uncertainty against each prompt and all distractors.
  const additionalVerbal = {
    "verbal-each-agreement": "has",
    "verbal-plural-modules": "require",
    "verbal-completed-past": "reviewed; ran",
    "verbal-gerund-list":
      "checking inputs, measuring queries, and documenting tradeoffs.",
    "verbal-relative-clause-agreement": "has; require",
    "verbal-modifier-actor":
      "After checking the schema, Priya wrote the query.",
    "verbal-bounded-observation":
      "The prototype issued fewer queries for the tested requests.",
    "verbal-mitigate-context":
      "Reduces the risk without necessarily eliminating it.",
    "verbal-tradeoff-preference":
      "A slower correct result is preferred to a faster incorrect result when those are the choices.",
    "verbal-sample-quantifier":
      "Each of the five sample queries met its budget.",
    "verbal-conditional-format": "The standard response.",
    "verbal-testing-summary":
      "The tested cases provide evidence while universal correctness remains unproven.",
    "verbal-resolve-pronoun": 'Nora told Eli, "I will rerun the test."',
    "verbal-retain-condition":
      "Save the record when validation passes; otherwise, skip the write.",
    "verbal-report-query-count":
      "In the fixture, the query count fell from 12 to 4; response time was not measured.",
    "verbal-measurable-requirement":
      "On the specified local fixture, response headers must be ready within 250 ms of handler entry.",
    "verbal-preserve-guarantee-scope":
      "The guarantee requires all writers to use the constraint; other write paths remain unexamined.",
    "verbal-preserve-draft-chronology":
      "After saving the draft, Mina requested a review while it was still unpublished.",
  };
  for (const [id, text] of Object.entries(additionalVerbal)) answer(id, text);
  assert.deepEqual(
    [...reviewed].sort(),
    [...byId.keys()].sort(),
    "Every published question needs a reviewed answer derivation",
  );
  return reviewed.size;
}

function verifyRejections(bank, manifest) {
  const mutations = [
    (copy) => {
      copy.items[0].extra = "unsupported";
    },
    (copy) => {
      delete copy.items[0].explanation;
    },
    (copy) => {
      copy.items[1].id = copy.items[0].id;
    },
    (copy) => {
      copy.items[0].answer = 4;
    },
    (copy) => {
      copy.items[0].options[1] = copy.items[0].options[0];
    },
    (copy) => {
      copy.items.pop();
    },
    (copy) => {
      copy.items[0].section = "LOGICAL";
    },
    (copy) => {
      copy.items[0].version = 0;
    },
    (copy) => {
      copy.version = 2;
    },
    (copy) => {
      copy.items[18].answer = 1.5;
    },
    (copy) => {
      copy.items[18].minutes = 1;
    },
    (copy) => {
      copy.items[18].prompt = copy.items[19].prompt;
    },
    (copy) => {
      copy.items[18].options[0] = " " + copy.items[18].options[0];
    },
    (copy) => {
      copy.items[18].version = 2;
    },
    (copy) => {
      copy.items[18].explanation = "TODO " + copy.items[18].explanation;
    },
    (copy) => {
      copy.items.push({
        ...copy.items.at(-1),
        id: "aptitude-verbal-unreviewed-extra",
      });
    },
    (copy) => {
      copy.items = {};
    },
    (copy) => {
      copy.items[0].explanation +=
        " This silently rewrites a historical version.";
    },
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(bank);
    mutate(copy);
    assert.throws(() => validateBank(copy));
  }
  const wrongKey = structuredClone(bank);
  wrongKey.items[0].answer = 0;
  assert.throws(() => verifyAnswers(wrongKey), /independently derived/u);
  let rejectedKeys = 1;
  for (let index = 1; index < bank.items.length; index++) {
    const copy = structuredClone(bank);
    copy.items[index].answer = (copy.items[index].answer + 1) % 4;
    assert.throws(
      () => verifyAnswers(copy),
      /independently derived/u,
      `${copy.items[index].id}: altered key must fail its own review`,
    );
    rejectedKeys++;
  }
  const trackMutations = [
    (copy) => {
      copy.extra = true;
    },
    (copy) => {
      copy.version = 2;
    },
    (copy) => {
      copy.topics.pop();
    },
    (copy) => {
      copy.topics[1].id = copy.topics[0].id;
    },
    (copy) => {
      copy.topics[0].section = "LOGICAL";
    },
    (copy) => {
      copy.topics[0].summary = "";
    },
    (copy) => {
      copy.topics[0].resourceMarkdown += "\n<script>alert(1)</script>";
    },
    (copy) => {
      copy.topics[0].resourceMarkdown = copy.topics[0].resourceMarkdown.replace(
        /worked example/iu,
        "Overview",
      );
    },
    (copy) => {
      copy.topics[0].resourceMarkdown = copy.topics[0].resourceMarkdown.replace(
        /reuse/giu,
        "repeat",
      );
    },
    (copy) => {
      copy.topics[0].practiceSets = null;
    },
    (copy) => {
      copy.topics[0].practiceSets[0].questionIds[0] =
        "aptitude-quant-does-not-exist";
    },
    (copy) => {
      copy.topics[0].practiceSets[0].questionIds[0] =
        "aptitude-logic-release-order";
    },
    (copy) => {
      copy.topics[0].practiceSets[0].questionIds[1] =
        copy.topics[0].practiceSets[0].questionIds[0];
    },
    (copy) => {
      copy.topics[0].practiceSets[1].questionIds[0] =
        copy.topics[0].practiceSets[0].questionIds[0];
    },
    (copy) => {
      copy.topics[1].practiceSets[0].questionIds[0] =
        copy.topics[0].practiceSets[0].questionIds[0];
    },
    (copy) => {
      copy.topics[0].mockSets[0].questionIds.reverse();
    },
    (copy) => {
      copy.topics[0].mockSets[0].questionIds.pop();
    },
    (copy) => {
      copy.topics[0].practiceSets[0].answer = 0;
    },
    (copy) => {
      copy.topics[0].practiceSets[1].id = copy.topics[0].practiceSets[0].id;
    },
  ];
  for (const mutate of trackMutations) {
    const copy = structuredClone(manifest);
    mutate(copy);
    assert.throws(() => validateTracks(copy, bank));
  }
  return {
    bank: mutations.length,
    keys: rejectedKeys,
    tracks: trackMutations.length,
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) ===
    fileURLToPath(pathToFileURL(resolve(process.argv[1])))
) {
  const path = process.argv[2] ?? new URL("./aptitude.json", import.meta.url);
  const bank = validateBank(JSON.parse(await readFile(path, "utf8")));
  const tracksPath =
    process.argv[3] ?? new URL("./aptitude-tracks.json", import.meta.url);
  const manifest = validateTracks(
    JSON.parse(await readFile(tracksPath, "utf8")),
    bank,
  );
  const reviewed = verifyAnswers(bank);
  const rejected = verifyRejections(bank, manifest);
  const practice = manifest.topics.reduce(
    (count, topic) => count + topic.practiceSets.length,
    0,
  );
  const mocks = manifest.topics.reduce(
    (count, topic) => count + topic.mockSets.length,
    0,
  );
  console.log(
    `PASS aptitude: ${bank.items.length} questions; 24 per domain; ${manifest.topics.length} authored topics; ${practice} practice and ${mocks} reused-pool mock sets; ${reviewed} reviewed answers; ${rejected.bank} invalid bank, ${rejected.keys} altered answer keys and ${rejected.tracks} invalid manifest mutations rejected. Original 18 objects preserved.`,
  );
}
