## Interview dependency refresh - 2026-11-14

The Gemini/resume integration uses the official Google Java SDK 2.3.0, PDFBox 3.0.8 and Apache POI 6.0.0. The resolved graph is recorded in backend/dependency-lock.txt. A new transitive Guava advisory was found and repaired by pinning 33.7.2-android, the patched version identified by the [maintainer advisory](https://github.com/google/guava/security/advisories/GHSA-xxph-c9ww-hj94). SDK fixture tests passed with that pin. The refreshed OSV check completed for **206 Maven packages with zero advisory records**; the frontend npm audit returned zero findings. These are current point-in-time dependency results, not an OS/container/security certification. Older results below are historical.

﻿# Dependency verification

The application uses Java 21 and Spring Boot **4.1.2**, with its compatible Jackson 3, Spring, Security, Session and Tomcat dependency set. npm lockfiles and the Maven BOM pin dependencies; backend/dependency-lock.txt records the resolved graph. H2 is explicitly pinned to **2.3.232** after a physical-connection regression exposed a CHECK-constraint lifecycle defect in 2.4.240. PostgreSQL remains the deployment database.

Reproduce advisory checks:

```powershell
node scripts/audit-maven.mjs
cd frontend
npm audit
cd ../runner
npm audit
```

The Maven script submits **only public coordinates and versions** to the [OSV batch API](https://google.github.io/osv.dev/post-v1-querybatch/). No source, emails, learner data, credentials or local paths are sent. It handles pagination, fails explicitly on network errors and exits 1 if advisory records remain. The final application check returned **158 packages checked, zero packages with advisory records**, with complete pagination. Its timestamp and graph are in docs/reports/maven-osv-audit.json. Frontend and runner npm audits also returned zero reported vulnerabilities at check time.

This is a point-in-time advisory lookup, not proof that the product has no vulnerabilities. It does not scan container/OS/JVM binaries or establish deployment security. Docker/image execution and OS scanning were unavailable locally. Recheck before release and after dependency updates. Standalone lab dependency verification is recorded separately in lab verification evidence.

The initial Boot 3.5 graph produced advisory records for Jackson, Tomcat, Log4j API, PostgreSQL JDBC, Commons Compress and Spring MVC. Compatible patches removed most records. Two Spring records concerned XsltView and SSE fragments, neither used here. The backend was migrated to supported Boot 4.1.2 in an isolated copy, tested against the same assertions, then promoted and verified again. No security assertions were disabled and no advisory suppression is used.

docs/reports/maven-advisory-triage.json preserves **initial, superseded** metadata and primary URLs; it is not the current graph or an open-findings report. V6 deliberately invalidates old sessions for the major upgrade. A physical-connection regression proves accounts, content, notes, drafts and completed plans survive. A stopped-process database/JAR backup preceded the actual upgrade.

Primary references checked: [Boot requirements](https://docs.spring.io/spring-boot/system-requirements.html), [Spring XSLT advisory](https://spring.io/security/cve-2026-47884/), [Spring SSE advisory](https://spring.io/security/cve-2026-47890/), [Tomcat security](https://tomcat.apache.org/security-10.html), [Jackson advisory](https://github.com/FasterXML/jackson-databind/security/advisories/GHSA-cxp5-3px4-pw24), [PostgreSQL JDBC advisory](https://github.com/pgjdbc/pgjdbc/security/advisories/GHSA-j92g-9f8w-j867), and [the pinned H2 release](https://github.com/h2database/h2database/releases/tag/version-2.3.232).

During the final reference-feature handoff, both npm audit and npm audit --fetch-timeout=10000 --fetch-retries=0 exited 1 because the registry bulk advisory endpoint failed. The latest audit refresh is unavailable; the earlier zero result is not substituted for it. No dependencies changed during this feature extension. Rerun with a functioning registry connection before release. See docs/reports/npm-audit-current.json.
