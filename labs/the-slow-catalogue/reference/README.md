# The Slow Catalogue — reference, version 2

This is an original fictional Quavik scenario. All records, logs and API examples are synthetic. No real payment service, customer system or employer material is used.

Requires Java 21 and Maven 3.9+. Pinned runtime: Spring Boot 4.1.2, H2 2.3.232; evaluator lab-evaluator-3. Run `mvn test`. The maintained reference should pass: Correct ordered data with at most two queries; uncategorized product preserved.

Run the local API with `mvn spring-boot:run` at http://127.0.0.1:8091. It binds loopback only, has synthetic volatile H2 data, and is a teaching app, not a public deployment.

Permitted submission change: `src/main/java/dev/quavik/lab/CatalogueService.java`. Explore tests locally, but editing tests cannot establish a verified result. Hosted evaluation, when configured, replaces tests/fixtures with immutable evaluator material and never accepts learner build commands.

Local results are SELF_REPORTED. No local report creates a verified badge. This project is trusted authored teaching material; do not run arbitrary downloaded learner code on your host.

## Investigation
TKT-052: The synthetic catalogue page returns correct titles, but query count grows linearly with page size. The operations worksheet records 21 queries for 20 products. Fix the access pattern while retaining uncategorized products.

CatalogueService uses Spring JdbcTemplate and an H2 fixture. Products optionally refer to categories. A counting JdbcTemplate wraps the exact query entry points used by the service; fixture writes are excluded.

## Progressive hints
1. The response can be correct while the data-access strategy is inefficient. Count queries around the action, excluding fixture setup.
2. Fetch related category labels as a group. A left join preserves products with no category.
3. A single ordered left join or a two-query batch lookup meets the budget. Keep row count and category correctness assertions.

## Follow-up
Optional relation constraint: include a product with category_id NULL and retain it with category null. The follow-up regression is leftJoinKeepsUncategorisedProduct. Do not meet the query budget by dropping data.

## Explanation checklist
Root cause; chosen fix; rejected alternative; monitoring; reflection. Preserve the first fix before the follow-up.

## Reference explanation
The baseline performs N+1 queries. The reference fetches products with category labels in one LEFT JOIN ordered by product ID. The optional relation matters: an inner join would pass a simplistic query budget while dropping uncategorized products. A two-query batch map is also valid and can be preferable when a join duplicates parent rows. The evaluator checks data independently and enforces at most two SELECT calls for a 20-row fixture. It counts the Spring JDBC entry points used by the project, not wire-level database traffic; production plans and indexes need separate measurement.
