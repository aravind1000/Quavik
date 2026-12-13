package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/** Runs when Docker is available; an explicit skip is not PostgreSQL verification. */
@Testcontainers(disabledWithoutDocker = true)
class PostgresMigrationTest {
  @Container
  static PostgreSQLContainer postgres =
      new PostgreSQLContainer(
          DockerImageName.parse(
                  "postgres:17.6-alpine@sha256:ef257d85f76e48da1c64832459b59fcaba1a4dac97bf5d7450c77753542eee94")
              .asCompatibleSubstituteFor("postgres"));

  @Test
  void postgresMigrationsAreRepeatableAndVersionConstraintsExist() throws Exception {
    var flyway =
        Flyway.configure()
            .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
            .load();
    int expected = flyway.info().pending().length;
    assertTrue(expected >= 6);
    assertEquals(expected, flyway.migrate().migrationsExecuted);
    assertEquals(0, flyway.migrate().migrationsExecuted);
    try (var connection =
            java.sql.DriverManager.getConnection(
                postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var statement = connection.createStatement();
        var rows =
            statement.executeQuery(
                "select count(*) from information_schema.tables where table_schema='public' and"
                    + " table_name in"
                    + " ('accounts','content_versions','execution_jobs','lab_explanations','portfolio')")) {
      assertTrue(rows.next());
      assertEquals(5, rows.getInt(1));
    }
  }
}
