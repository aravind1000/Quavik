# Implementation references

These official references informed framework integration and test design. Learning content and fixtures are original. Application and lab dependencies now share Spring Boot 4.1.2 / Java 21, with an explicit tested H2 2.3.232 compatibility pin.

- Spring Boot 4.1 testing: https://docs.spring.io/spring-boot/reference/testing/spring-boot-applications.html — checked during the upgrade; the page identifies 4.1.2 and JUnit-based test support.
- Spring Boot 4 migration: https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Migration-Guide — focused framework/test starters and Jackson 3 migration. Lab business code and acceptance assertions were preserved.
- Spring Framework transaction annotations: https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html — proxy-mode self-invocation and rollback semantics. The rolling current page may describe a newer framework; labs use only APIs present in the pinned Boot-managed framework.
- Spring Framework programmatic transactions: https://docs.spring.io/spring-framework/reference/data-access/transaction/programmatic.html — the complete TransactionTemplate alternative uses the same rollback/commit contract without requiring an AOP proxy.
- Spring Framework cache annotations: https://docs.spring.io/spring-framework/reference/integration/cache/annotations.html — read and eviction key identity, cache interception. Newer optional features on the rolling page are not used by these labs.
- H2 server tutorial: https://h2database.com/html/tutorial.html#using_server — the Last Seat multi-JVM authored regression uses a precreated in-memory database, loopback-only TCP server and no remote database creation. The H2 dependency remains pinned by the Boot BOM.

Versioned dependencies are resolved by Maven through the pinned Boot parent. No external articles, paid materials, real customer data or employer code are embedded.
