# The Stale Profile — reference, version 2

This is an original fictional Quavik scenario. All records, logs and API examples are synthetic. No real payment service, customer system or employer material is used.

Requires Java 21 and Maven 3.9+. Pinned runtime: Spring Boot 4.1.2, H2 2.3.232; evaluator lab-evaluator-4. Run `mvn test`. The maintained reference should pass: Second read is a demonstrated hit; rename reloads the new value; tenant identities remain separate.

Run the local API with `mvn spring-boot:run` at http://127.0.0.1:8091. It binds loopback only, has synthetic volatile H2 data, and is a teaching app, not a public deployment.

Permitted submission change: `src/main/java/dev/quavik/lab/ProfileService.java`. Explore tests locally, but editing tests cannot establish a verified result. Hosted evaluation, when configured, replaces tests/fixtures with immutable evaluator material and never accepts learner build commands.

Local results are SELF_REPORTED. No local report creates a verified badge. This project is trusted authored teaching material; do not run arbitrary downloaded learner code on your host.

## Investigation
TKT-074: Renaming profile 1 changes its database row, but a subsequent API read returns the previous name. An independent report says tenant north and tenant south both use profile ID 1.

ProfileService uses real Spring @Cacheable and @CacheEvict advice over a ConcurrentMapCacheManager. JDBC is scoped by tenant and profile ID. A database-read counter proves warm-cache hits. The baseline cache key omits tenant and evicts by the mutable display name.

## Progressive hints
1. Prime the cache and assert that the second read does not load the database. A cold read test misses invalidation.
2. Compare the read key with the eviction key. A display name is not stable identity.
3. Use the same immutable (tenant,id) key for both operations. The SQL predicate must remain tenant-scoped.

## Follow-up
Tenant collision constraint: two tenants both have profile ID 1. Warm north first and then read south; south must receive its own fixture. The follow-up regression is tenantIdentityIsPartOfTheCacheKey.

## Explanation checklist
Root cause; chosen fix; rejected alternative; monitoring; reflection. Preserve the first fix before the follow-up.

## Reference explanation
The baseline evicts a display-name key, leaving the ID-keyed entry stale. Its ID-only key also mixes tenants. The reference uses Spring SimpleKey(tenant,id) consistently for lookup and eviction. Tests prove a warm hit using a read counter, then update and verify a reload. A write-through update with the same stable identity can also work if it respects transaction commit ordering. The local cache demonstrates one-process behavior; multi-node invalidation needs a shared cache, reliable events, version checking or a documented TTL. No distributed freshness guarantee is claimed by this lab.

## Other valid approaches
See [complete reviewed alternatives](approaches/README.md). They use the same immutable acceptance tests.
