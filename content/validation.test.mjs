import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  validateCatalogue,
  validateSeedQuality,
  validateDsaEvaluator,
  validateSqlEvaluator,
  SEED_IDS,
} from "./validation.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const read = (name) =>
  JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
const original = read("catalogue.json"),
  roadmap = read("roadmap.json");
const dsa = original.items.find((item) => item.kind === "DSA"),
  sql = original.items.find((item) => item.kind === "SQL");
const dsaManifest = read(`evaluators/dsa/${dsa.id}.json`),
  sqlManifest = read(`evaluators/sql/${sql.id}.json`);
const clone = (value) => structuredClone(value);
function alone() {
  const item = {
    ...clone(dsa),
    id: "dsa-new-authored-question",
    prerequisites: [],
  };
  const catalogue = { version: 1, items: [item] };
  const track = {
    id: "new-learning-track",
    version: 1,
    title: "New learning track",
    summary: "A deterministic release fixture.",
    sections: [
      { id: "first-section", title: "First section", items: [item.id] },
    ],
  };
  const evaluator = { ...clone(dsaManifest), contentId: item.id };
  return { item, catalogue, track, evaluator };
}
function temporary(t) {
  const base = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(
    path.join(base, "quavik-validation-test-"),
  );
  t.after(() => {
    const resolved = path.resolve(directory);
    assert(
      resolved.startsWith(base + path.sep) &&
        path.basename(resolved).startsWith("quavik-validation-test-"),
    );
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return directory;
}
function cli(args) {
  return spawnSync(
    process.execPath,
    [path.join(root, "validate.mjs"), ...args],
    { encoding: "utf8", timeout: 120000, maxBuffer: 2 * 1024 * 1024 },
  );
}
function save(filename, value) {
  fs.writeFileSync(filename, JSON.stringify(value));
  return filename;
}

test("original authored seed IDs and compiled-fixture shapes remain intact", () => {
  const result = validateCatalogue(original, roadmap);
  validateSeedQuality(original);
  for (const [kind, ids] of Object.entries(SEED_IDS))
    assert(result.counts[kind] >= ids.length);
  for (const item of original.items) {
    if (item.kind === "DSA")
      validateDsaEvaluator(item, read(`evaluators/dsa/${item.id}.json`));
    if (item.kind === "SQL")
      validateSqlEvaluator(item, read(`evaluators/sql/${item.id}.json`));
  }
});

test("a twenty-first DSA exercise and forty-sixth roadmap entry pass without changing limits", () => {
  const expanded = clone(original),
    track = clone(roadmap),
    fixture = alone();
  expanded.items.push(fixture.item);
  track.sections[0].items.push(fixture.item.id);
  const result = validateCatalogue(expanded, track);
  assert.equal(
    result.counts.DSA,
    original.items.filter((item) => item.kind === "DSA").length + 1,
  );
  assert.equal(result.total, original.items.length + 1);
  validateSeedQuality(expanded);
});

test("generic validation permits smaller releases while explicit starter-quality check protects seed inventory", () => {
  const { catalogue, track } = alone();
  assert.equal(validateCatalogue(catalogue, track).total, 1);
  assert.throws(() => validateSeedQuality(catalogue), /seed missing/);
});

test("roadmap section identifiers and empty groups match the database administration contract", () => {
  const { catalogue, track } = alone();
  delete track.version;
  track.sections[0].id = "DSA_Section";
  track.sections.push({ id: "future_group", title: "Future group", items: [] });
  assert.equal(validateCatalogue(catalogue, track).total, 1);
  track.version = 0;
  assert.throws(() => validateCatalogue(catalogue, track), /roadmap.version/);
  track.version = null;
  assert.throws(() => validateCatalogue(catalogue, track), /roadmap.version/);
});

test("content identifiers and Unicode metadata match server-authoring limits", () => {
  const { catalogue, track, item } = alone();
  item.id = "1a";
  item.title = "学".repeat(180);
  track.sections[0].items = [item.id];
  assert.equal(validateCatalogue(catalogue, track).total, 1);
  item.title += "学";
  assert.throws(() => validateCatalogue(catalogue, track), /180 characters/);
  item.title = "Valid title";
  item.topic = "t".repeat(81);
  assert.throws(() => validateCatalogue(catalogue, track), /80 characters/);
});

test("malformed examples, knowledge checks and code metadata are rejected deliberately", () => {
  const mutations = [
    (item) => {
      item.examples = null;
    },
    (item) => {
      item.examples = [{}];
    },
    (item) => {
      item.examples[0].input = 1;
    },
    (item) => {
      item.examples[0].output = "€".repeat(11000);
    },
    (item) => {
      item.hints = "not an array";
    },
    (item) => {
      item.hints = ["only one"];
    },
    (item) => {
      item.referenceCode = "";
    },
    (item) => {
      item.starterCode = null;
    },
    (item) => {
      item.version = 1.5;
    },
    (item) => {
      item.minutes = 0;
    },
    (item) => {
      item.prerequisites = null;
    },
    (item) => {
      item.checks = [
        {
          question: "Question",
          options: ["same", "SAME"],
          answer: 0,
          explanation: "A reviewed explanation.",
        },
      ];
    },
  ];
  for (const mutate of mutations) {
    const fixture = alone();
    mutate(fixture.item);
    assert.throws(() => validateCatalogue(fixture.catalogue, fixture.track));
  }
});

test("duplicate IDs, dangling prerequisites, cycles and incomplete roadmaps fail", () => {
  const duplicate = clone(original);
  duplicate.items.push(clone(duplicate.items[0]));
  assert.throws(
    () => validateCatalogue(duplicate, roadmap),
    /Duplicate content ID/,
  );
  const missing = clone(original);
  missing.items[0].prerequisites = ["does-not-exist"];
  assert.throws(
    () => validateCatalogue(missing, roadmap),
    /missing prerequisite/,
  );
  const cycle = clone(original);
  cycle.items[0].prerequisites = [cycle.items[1].id];
  cycle.items[1].prerequisites = [cycle.items[0].id];
  assert.throws(() => validateCatalogue(cycle, roadmap), /cycle/);
  const track = clone(roadmap);
  track.sections[0].items.pop();
  assert.throws(() => validateCatalogue(original, track), /cover every/);
  const repeated = clone(roadmap);
  repeated.sections[0].items.push(repeated.sections[0].items[0]);
  assert.throws(
    () => validateCatalogue(original, repeated),
    /Duplicate roadmap/,
  );
});

test("private Java fixtures reject wrong identity/version, malformed cases and conflicting examples", () => {
  const mutations = [
    (value) => {
      value.version++;
    },
    (value) => {
      value.contentId = "another-question";
    },
    (value) => {
      value.cases = null;
    },
    (value) => {
      value.cases = value.cases.slice(0, 4);
    },
    (value) => {
      value.cases[0].output = 8;
    },
    (value) => {
      value.cases[0].input = {};
    },
    (value) => {
      value.cases[1] = { ...value.cases[0], output: "conflicting" };
    },
    (value) => {
      value.cases[0].output = "disagrees with the public example";
    },
  ];
  for (const mutate of mutations) {
    const value = clone(dsaManifest);
    mutate(value);
    assert.throws(() => validateDsaEvaluator(dsa, value));
  }
});

test("SQL fixtures enforce declared columns, row widths, primitive values and visible example semantics", () => {
  const mutations = [
    (value) => {
      value.version++;
    },
    (value) => {
      value.columns = ["wrong"];
    },
    (value) => {
      value.cases = [];
    },
    (value) => {
      value.rows = null;
    },
    (value) => {
      value.cases[0].rows[0].push("extra column");
    },
    (value) => {
      value.cases[0].rows[0][0] = {};
    },
    (value) => {
      value.cases[0].seed = null;
    },
    (value) => {
      value.rows[0][0] = 999;
    },
  ];
  for (const mutate of mutations) {
    const value = clone(sqlManifest);
    mutate(value);
    assert.throws(() => validateSqlEvaluator(sql, value));
  }
  const invalid = clone(sql);
  invalid.examples[0].output = "not JSON";
  assert.throws(
    () => validateSqlEvaluator(invalid, sqlManifest),
    /JSON row matrix/,
  );
});

test("CLI accepts separate catalogue/roadmap/evaluator paths containing spaces without executing in schema-only mode", (t) => {
  const directory = temporary(t),
    { item, catalogue, track, evaluator } = alone();
  const evaluators = path.join(directory, "private evaluators");
  fs.mkdirSync(path.join(evaluators, "dsa"), { recursive: true });
  save(path.join(evaluators, "dsa", `${item.id}.json`), evaluator);
  const result = cli([
    "--catalogue",
    save(path.join(directory, "new catalogue.json"), catalogue),
    "--roadmap",
    save(path.join(directory, "new roadmap.json"), track),
    "--evaluators",
    evaluators,
    "--schema-only",
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 DSA/);
  assert.match(result.stdout, /reference code was not compiled or executed/);
});

test("admin release supports embedded manifests and inline private evaluationCases with no hardcoded catalogue totals", (t) => {
  const directory = temporary(t),
    { item, catalogue, track, evaluator } = alone();
  const release = {
    catalogue,
    roadmap: track,
    evaluators: { dsa: { [item.id]: evaluator }, sql: {} },
  };
  const filename = save(path.join(directory, "release.json"), release);
  assert.equal(cli(["--release", filename, "--schema-only"]).status, 0);
  release.evaluators.dsa = {};
  item.evaluationCases = evaluator.cases;
  save(filename, release);
  assert.equal(cli(["--release", filename, "--schema-only"]).status, 0);
  delete release.roadmap;
  save(filename, release);
  assert.notEqual(cli(["--release", filename, "--schema-only"]).status, 0);
  assert.equal(
    cli(["--release", filename, "--references-only", "--schema-only"]).status,
    0,
  );
  item.evaluationCases[0].output = "wrong";
  save(filename, release);
  assert.notEqual(
    cli(["--release", filename, "--references-only", "--schema-only"]).status,
    0,
  );
});

test("fresh SQL exports derive visible rows when the exported evaluator has only columns and fixtures", (t) => {
  const directory = temporary(t),
    item = {
      ...clone(sql),
      id: "sql-new-authored-question",
      prerequisites: [],
    };
  const { track } = alone();
  delete track.version;
  track.sections[0].items = [item.id];
  const release = {
    catalogue: { version: 1, items: [item] },
    roadmap: track,
    evaluators: {
      dsa: {},
      sql: {
        [item.id]: {
          contentId: item.id,
          version: item.version,
          columns: item.resultColumns,
          cases: sqlManifest.cases,
        },
      },
    },
  };
  const filename = save(path.join(directory, "sql release.json"), release);
  const valid = cli(["--release", filename, "--schema-only"]);
  assert.equal(valid.status, 0, valid.stderr);
  release.evaluators.sql[item.id].rows = null;
  save(filename, release);
  assert.notEqual(cli(["--release", filename, "--schema-only"]).status, 0);
});

test("a focused reference check is not blocked by an unrelated unfinished draft", (t) => {
  const directory = temporary(t),
    { item, catalogue, evaluator } = alone();
  catalogue.items.push({
    id: "lesson-unfinished-draft",
    kind: "LESSON",
    title: "An unfinished draft",
  });
  const release = {
    catalogue,
    evaluators: { dsa: { [item.id]: evaluator }, sql: {} },
  };
  const filename = save(
    path.join(directory, "mixed draft export.json"),
    release,
  );
  assert.notEqual(
    cli(["--release", filename, "--references-only", "--schema-only"]).status,
    0,
  );
  const focused = cli(["--release", filename, "--content", item.id]);
  assert.equal(focused.status, 0, focused.stderr);
  assert.match(focused.stdout, /FOCUSED reference check/);
  assert.match(focused.stdout, /readiness were not checked/);
  assert.match(focused.stdout, /6 Java reference and visible-example cases/);
  assert.match(focused.stdout, /1 items \(1 DSA, 0 SQL, 0 LESSON/);
  assert.notEqual(
    cli(["--release", filename, "--content", "does-not-exist", "--schema-only"])
      .status,
    0,
  );
  item.referenceCode = "";
  save(filename, release);
  assert.notEqual(
    cli(["--release", filename, "--content", item.id, "--schema-only"]).status,
    0,
  );
});

test("reviewed release command actually compiles a correct reference and rejects a wrong reference", (t) => {
  const directory = temporary(t),
    { item, catalogue, track, evaluator } = alone();
  const release = {
    catalogue,
    roadmap: track,
    evaluators: { dsa: { [item.id]: evaluator }, sql: {} },
  };
  const filename = save(path.join(directory, "reviewed release.json"), release);
  const correct = cli(["--release", filename]);
  assert.equal(correct.status, 0, correct.stderr);
  assert.match(
    correct.stdout,
    /6 Java reference and visible-example cases across 1 compiled solutions/,
  );
  item.referenceCode =
    'public class Solution { public static String solve(String input) { return "WRONG"; } }';
  save(filename, release);
  const wrong = cli(["--release", filename]);
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stderr, /expected .* but got WRONG/);
});
