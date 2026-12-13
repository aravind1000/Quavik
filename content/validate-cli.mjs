// Trusted author release command. Never invoke from an HTTP handler or with learner code.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveH2 } from "./h2-runtime.mjs";
import {
  validateCatalogue,
  validateItem,
  KINDS,
  validateSeedQuality,
  validateDsaEvaluator,
  validateSqlEvaluator,
} from "./validation.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const flags = {};
for (let index = 2; index < process.argv.length; index++) {
  const flag = process.argv[index];
  if (["--schema-only", "--seed-quality", "--references-only"].includes(flag))
    flags[flag] = true;
  else if (
    [
      "--catalogue",
      "--roadmap",
      "--evaluators",
      "--release",
      "--content",
    ].includes(flag)
  ) {
    if (!process.argv[index + 1] || process.argv[index + 1].startsWith("--"))
      throw new Error(`${flag} needs a file or directory path`);
    if (flags[flag]) throw new Error(`Duplicate option ${flag}`);
    flags[flag] = process.argv[++index];
  } else throw new Error(`Unknown option ${flag}`);
}
if (flags["--release"] && (flags["--catalogue"] || flags["--roadmap"]))
  throw new Error("--release cannot be combined with --catalogue or --roadmap");
if (flags["--content"] && flags["--seed-quality"])
  throw new Error(
    "Use --seed-quality for the complete catalogue, not a focused content check",
  );
function readJson(filename) {
  if (fs.statSync(filename).size > 50 * 1024 * 1024)
    throw new Error(
      `Content file exceeds the 50 MiB release limit: ${filename}`,
    );
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}
const release = flags["--release"]
  ? readJson(path.resolve(flags["--release"]))
  : undefined;
const cataloguePath = path.resolve(
  flags["--catalogue"] ?? path.join(root, "catalogue.json"),
);
let catalogue = release?.catalogue ?? readJson(cataloguePath);
const roadmap =
  flags["--references-only"] || flags["--content"]
    ? undefined
    : release
      ? release.roadmap
      : readJson(
          path.resolve(
            flags["--roadmap"] ??
              path.join(path.dirname(cataloguePath), "roadmap.json"),
          ),
        );
if (
  release &&
  (!release.catalogue ||
    !release.evaluators ||
    (!flags["--references-only"] && !flags["--content"] && !release.roadmap))
)
  throw new Error("Release needs catalogue, roadmap and evaluators objects");
const evaluatorRoot = path.resolve(
  flags["--evaluators"] ?? path.join(path.dirname(cataloguePath), "evaluators"),
);
let summary;
if (flags["--content"]) {
  if (catalogue?.version !== 1 || !Array.isArray(catalogue.items))
    throw new Error("Unsupported catalogue schema");
  const matches = catalogue.items.filter(
    (item) => item?.id === flags["--content"],
  );
  if (matches.length !== 1)
    throw new Error(
      "The selected content ID must exist exactly once in the release",
    );
  const selected = validateItem(matches[0]);
  catalogue = { version: 1, items: [selected] };
  summary = {
    total: 1,
    counts: Object.fromEntries(
      KINDS.map((kind) => [kind, kind === selected.kind ? 1 : 0]),
    ),
  };
} else summary = validateCatalogue(catalogue, roadmap);
if (flags["--seed-quality"]) validateSeedQuality(catalogue);
const dsa = catalogue.items.filter((item) => item.kind === "DSA");
const sql = catalogue.items.filter((item) => item.kind === "SQL");
function manifest(item, kind) {
  const embedded = release?.evaluators?.[kind];
  if (embedded && Object.hasOwn(embedded, item.id)) {
    const value = embedded[item.id];
    if (
      kind === "sql" &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !Object.hasOwn(value, "rows")
    )
      return { ...value, rows: JSON.parse(item.examples[0].output) };
    return value;
  }
  if (kind === "dsa" && Object.hasOwn(item, "evaluationCases"))
    return {
      contentId: item.id,
      version: item.version,
      cases: item.evaluationCases,
    };
  if (kind === "sql" && Object.hasOwn(item, "sqlEvaluatorCases"))
    return {
      contentId: item.id,
      version: item.version,
      columns: item.resultColumns,
      rows: JSON.parse(item.examples[0].output),
      cases: item.sqlEvaluatorCases,
    };
  return readJson(path.join(evaluatorRoot, kind, `${item.id}.json`));
}
const dsaFixtures = new Map(
  dsa.map((item) => [
    item.id,
    validateDsaEvaluator(item, manifest(item, "dsa")),
  ]),
);
const sqlFixtures = new Map(
  sql.map((item) => [
    item.id,
    validateSqlEvaluator(item, manifest(item, "sql")),
  ]),
);
console.log(
  `PASS ${flags["--content"] ? "selected item schema and evaluator fixtures" : "schema, evaluator fixtures, unique IDs and prerequisite DAG"}: ${summary.total} items (${Object.entries(
    summary.counts,
  )
    .map(([kind, count]) => `${count} ${kind}`)
    .join(", ")})`,
);
console.log(
  flags["--content"]
    ? `FOCUSED reference check for ${flags["--content"]}. Complete catalogue, prerequisite and roadmap readiness were not checked.`
    : flags["--references-only"]
      ? "Roadmap validation deliberately omitted (--references-only)."
      : `PASS roadmap covers all ${summary.total} current content IDs exactly once.`,
);
if (flags["--seed-quality"])
  console.log(
    "PASS original starter seed IDs retained; additional authored items are permitted.",
  );
if (flags["--schema-only"]) {
  console.log(
    "SCHEMA ONLY: reference code was not compiled or executed. This is not reference-regression evidence.",
  );
  process.exit(0);
}
const h2Runtime = sql.length ? resolveH2(root) : undefined;
if (h2Runtime)
  console.log(`Using H2 ${h2Runtime.version} from ${h2Runtime.source}`);
console.log(
  "Running reviewed author references locally; this command is not a learner execution endpoint.",
);
const temporaryRoot = fs.realpathSync(os.tmpdir());
const work = fs.mkdtempSync(
  path.join(temporaryRoot, "quavik-authored-refs-"),
);
function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `${command} failed: ${result.error || result.stderr || result.stdout}`,
    );
  return result.stdout;
}
const b64 = (value) => Buffer.from(String(value), "utf8").toString("base64");
function compile(sources) {
  const args = [
    "--release",
    "21",
    "-encoding",
    "UTF-8",
    "-d",
    work,
    ...sources,
  ];
  const argfile = path.join(work, "javac.args");
  fs.writeFileSync(
    argfile,
    args
      .map(
        (value) =>
          `"${String(value).replaceAll("\\", "/").replaceAll('"', '\\"')}"`,
      )
      .join("\n"),
  );
  run("javac", [`@${argfile}`]);
}
try {
  if (dsa.length) {
    const sources = [],
      methods = [],
      entrypoints = [];
    let count = 0;
    for (const [index, item] of dsa.entries()) {
      const pack = `ref${index}`,
        directory = path.join(work, pack);
      fs.mkdirSync(directory);
      const source = path.join(directory, "Solution.java");
      fs.writeFileSync(source, `package ${pack};\n${item.referenceCode}`);
      sources.push(source);
      const calls = [];
      for (const fixture of [...dsaFixtures.get(item.id), ...item.examples]) {
        calls.push(
          `check("${item.id}","${b64(fixture.input)}","${b64(fixture.output)}",${pack}.Solution::solve);`,
        );
        count++;
      }
      methods.push(`static void problem${index}(){${calls.join("\n")}}`);
      entrypoints.push(`problem${index}();`);
    }
    const harness = path.join(work, "ReferenceChecks.java");
    fs.writeFileSync(
      harness,
      `import java.util.*;import java.util.function.*;import java.nio.charset.*;public class ReferenceChecks{static String decode(String x){return new String(Base64.getDecoder().decode(x),StandardCharsets.UTF_8);}static void check(String id,String input,String expected,Function<String,String> solve){String actual=solve.apply(decode(input));if(!Objects.equals(actual,decode(expected)))throw new AssertionError(id+" expected "+decode(expected)+" but got "+actual);}${methods.join("\n")}public static void main(String[] args){${entrypoints.join("\n")}System.out.println("PASS ${count} Java reference and visible-example cases across ${dsa.length} compiled solutions");}}`,
    );
    sources.push(harness);
    compile(sources);
    console.log(run("java", ["-cp", work, "ReferenceChecks"]).trim());
  }
  if (sql.length) {
    const calls = [];
    for (const item of sql)
      for (const [index, fixture] of sqlFixtures.get(item.id).entries()) {
        const expected = `new String[][]{${fixture.rows.map((row) => `new String[]{${row.map((value) => (value === null ? "null" : `dec("${b64(value)}")`)).join(",")}}`).join(",")}}`;
        calls.push(
          `check("${item.id}-case${index}","${b64(item.sqlDDL)}","${b64(fixture.seed)}","${b64(item.referenceCode)}",${item.resultColumns.length},${expected});`,
        );
      }
    const harness = path.join(work, "SqlReferenceChecks.java");
    fs.writeFileSync(
      harness,
      `import java.sql.*;import java.util.*;import java.nio.charset.*;public class SqlReferenceChecks{static String dec(String value){return new String(Base64.getDecoder().decode(value),StandardCharsets.UTF_8);}static void check(String id,String ddl,String seed,String query,int columns,String[][] expected)throws Exception{try(Connection connection=DriverManager.getConnection("jdbc:h2:mem:"+id+";MODE=PostgreSQL")){try(Statement statement=connection.createStatement()){statement.setQueryTimeout(5);statement.execute(dec(ddl));if(!dec(seed).isBlank())statement.execute(dec(seed));try(ResultSet result=statement.executeQuery(dec(query))){if(result.getMetaData().getColumnCount()!=columns)throw new AssertionError(id+" column count");int row=0;while(result.next()){if(row>=expected.length)throw new AssertionError(id+" extra row");for(int col=0;col<expected[row].length;col++)if(!Objects.equals(result.getString(col+1),expected[row][col]))throw new AssertionError(id+" row "+row+" col "+col);row++;}if(row!=expected.length)throw new AssertionError(id+" missing rows");}}}}public static void main(String[]args)throws Exception{Class.forName("org.h2.Driver");${calls.join("\n")}System.out.println("PASS ${calls.length} fixture checks across ${sql.length} authored SQL references on disposable H2 PostgreSQL-mode databases (not production PostgreSQL proof)");}}`,
    );
    compile([harness]);
    console.log(
      run("java", [
        "-cp",
        `${work}${path.delimiter}${h2Runtime.jar}`,
        "SqlReferenceChecks",
      ]).trim(),
    );
  }
  if (!dsa.length && !sql.length)
    console.log(
      "PASS authored content metadata; this release contains no coding references to execute.",
    );
} finally {
  const resolved = path.resolve(work);
  if (
    !resolved.startsWith(temporaryRoot + path.sep) ||
    !path.basename(resolved).startsWith("quavik-authored-refs-")
  )
    throw new Error(
      "Refusing cleanup outside the generated temporary workspace",
    );
  fs.rmSync(resolved, { recursive: true, force: true });
}
