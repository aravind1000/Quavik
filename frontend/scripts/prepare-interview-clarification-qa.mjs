// Prepare a Java argument file for the src/test-only browser application. No production hook.
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { delimiter, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (
  process.env.QUAVIK_INTERVIEW_QA !== "true" ||
  process.env.QA_API_URL !== "http://127.0.0.1:8081" ||
  process.env.UI_BASE_URL !== "http://127.0.0.1:4173"
)
  throw new Error("Interview QA requires explicit disposable origins");
const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const backend = join(root, "backend");
const reports = join(backend, "target", "surefire-reports");
const testClasses = join(backend, "target", "test-classes");
await stat(
  join(testClasses, "com", "quavik", "InterviewClarificationBrowserQa.class"),
);
const names = (await readdir(reports))
  .filter((name) => /^TEST-.*\.xml$/.test(name))
  .sort();
let classpath;
for (const name of names) {
  const path = join(reports, name);
  if ((await stat(path)).size > 16_777_216) continue;
  const xml = await readFile(path, "utf8");
  const match =
    xml.match(/<property name="surefire\.test\.class\.path" value="([^"]+)"/) ??
    xml.match(/<property name="java\.class\.path" value="([^"]+)"/);
  if (!match) continue;
  const value = match[1]
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
  if (value.length > 200_000 || /[\0\r\n"]/u.test(value))
    throw new Error("Unexpected Java test classpath");
  const entries = value.split(delimiter).filter(Boolean);
  if (!entries.some((entry) => resolve(entry) === testClasses)) continue;
  if (
    !entries.some(
      (entry) => resolve(entry) === join(backend, "target", "classes"),
    )
  )
    continue;
  for (const entry of entries) await stat(entry);
  classpath = entries
    .map((entry) => entry.replaceAll("\\", "/"))
    .join(delimiter);
  break;
}
if (!classpath)
  throw new Error(
    "Run backend Maven tests first to resolve the real test classpath",
  );
const argumentFile = join(
  backend,
  "target",
  "interview-clarification-browser-qa.args",
);
await writeFile(
  argumentFile,
  `-cp\n"${classpath}"\ncom.quavik.InterviewClarificationBrowserQa\n`,
);
console.log(relative(root, argumentFile));
