// Explicit loopback-only transport fixture for isolated Alfa browser tests.
import { createServer } from "node:http";
if (process.env.QUAVIK_ALFA_QA !== "true") {
  throw new Error("This synthetic source requires QUAVIK_ALFA_QA=true.");
}
const records = [
  ...Array.from({ length: 28 }, (_, i) => ({
    titleSlug: `qa-alfa-dsa-${String(i + 1).padStart(2, "0")}`,
    title: `Synthetic DSA source fixture ${String(i + 1).padStart(2, "0")}`,
    questionFrontendId: String(i + 1),
    difficulty: i % 2 ? "Medium" : "Easy",
    isPaidOnly: i % 3 === 0,
    topicTags: [{ name: "Array", slug: "array" }],
  })),
  ...Array.from({ length: 3 }, (_, i) => ({
    titleSlug: `qa-alfa-sql-${i + 1}`,
    title: `Synthetic SQL source fixture ${i + 1}`,
    questionFrontendId: String(29 + i),
    difficulty: "Easy",
    isPaidOnly: i === 0,
    topicTags: [{ name: "Database", slug: "database" }],
  })),
];
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:5139");
  if (url.pathname !== "/problems" || req.method !== "GET") {
    res.writeHead(404).end();
    return;
  }
  const skip = Number(url.searchParams.get("skip") || 0);
  const limit = Number(url.searchParams.get("limit") || 100);
  if (!Number.isInteger(skip) || skip < 0 || limit < 1 || limit > 100) {
    res.writeHead(400).end();
    return;
  }
  const page = records.slice(skip, skip + Math.min(limit, 25));
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      fixture: "SYNTHETIC_QA_ONLY",
      totalQuestions: records.length,
      count: page.length,
      problemsetQuestionList: page,
    }),
  );
});
server.listen(5139, "127.0.0.1", () =>
  console.log("Synthetic Alfa QA source listening on loopback port 5139"),
);
process.on("SIGINT", () => server.close());
process.on("SIGTERM", () => server.close());
