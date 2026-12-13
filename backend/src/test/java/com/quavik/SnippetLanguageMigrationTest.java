package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.*;
import java.sql.*;
import java.util.*;
import java.util.regex.Pattern;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class SnippetLanguageMigrationTest {
  @Test
  void backendAllowlistMatchesThePinnedFrontendRegistry() throws Exception {
    String source = Files.readString(Path.of("../frontend/src/editor-languages.ts"));
    String list = source.substring(source.indexOf('[') + 1, source.indexOf("] as const"));
    var matcher = Pattern.compile("\"([^\"]+)\"").matcher(list);
    Set<String> ids = new HashSet<>();
    while (matcher.find()) assertTrue(ids.add(matcher.group(1).toUpperCase(Locale.ROOT)));
    assertEquals(91, ids.size());
    assertEquals(ids, SnippetLanguages.IDS);
  }

  @Test
  void wideningRetainsLegacySourcesTagsAndTimestampsAndRejectsUnlistedIds() throws Exception {
    String url =
        "jdbc:h2:mem:snippet-language-upgrade;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("9").load().migrate();
    String account = Db.id(), java = Db.id(), sql = Db.id();
    String original = "\r\n  Original private text <script> is source, not executed\n";
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      statement.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('"
              + account
              + "','migration@example.test','not-a-password','Migration"
              + " learner','UTC','LEARNER',true,false,TIMESTAMP WITH TIME ZONE '2026-11-04"
              + " 00:00:00+00')");
      try (var insert =
          connection.prepareStatement(
              "insert into"
                  + " workspace_snippets(id,account_id,title,language,code,description,content_version,created_at,updated_at)"
                  + " values(?,?,?,?,?,'Preserve description',7,TIMESTAMP WITH TIME ZONE"
                  + " '2026-11-03 00:00:00+00',TIMESTAMP WITH TIME ZONE '2026-11-04"
                  + " 00:00:00+00')")) {
        for (String language : new String[] {"JAVA", "SQL"}) {
          insert.setString(1, language.equals("JAVA") ? java : sql);
          insert.setString(2, account);
          insert.setString(3, "Original " + language);
          insert.setString(4, language);
          insert.setString(5, original);
          insert.executeUpdate();
        }
      }
      statement.executeUpdate(
          "insert into workspace_snippet_tags(snippet_id,tag,search_key,position) values('"
              + java
              + "','Keep Display','keep display',0)");
    }
    var upgrade = Flyway.configure().dataSource(url, "sa", "").target("10").load();
    assertEquals(1, upgrade.migrate().migrationsExecuted);
    assertTrue(upgrade.validateWithResult().validationSuccessful);
    assertEquals(0, upgrade.migrate().migrationsExecuted);
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      try (var rows =
          statement.executeQuery(
              "select"
                  + " id,account_id,title,language,code,description,content_version,created_at,updated_at"
                  + " from workspace_snippets order by language")) {
        assertTrue(rows.next());
        assertEquals(java, rows.getString("id"));
        assertEquals(account, rows.getString("account_id"));
        assertEquals("JAVA", rows.getString("language"));
        assertEquals(original, rows.getString("code"));
        assertEquals("Original JAVA", rows.getString("title"));
        assertEquals("Preserve description", rows.getString("description"));
        assertEquals(7, rows.getInt("content_version"));
        assertEquals(
            "2026-11-03T00:00Z",
            rows.getObject("created_at", java.time.OffsetDateTime.class).toString());
        assertEquals(
            "2026-11-04T00:00Z",
            rows.getObject("updated_at", java.time.OffsetDateTime.class).toString());
        assertTrue(rows.next());
        assertEquals(sql, rows.getString("id"));
        assertEquals("SQL", rows.getString("language"));
        assertEquals(original, rows.getString("code"));
        assertFalse(rows.next());
      }
      try (var rows =
          statement.executeQuery(
              "select tag from workspace_snippet_tags where snippet_id='" + java + "'")) {
        assertTrue(rows.next());
        assertEquals("Keep Display", rows.getString(1));
      }
      for (String language : SnippetLanguages.IDS)
        assertEquals(
            1,
            statement.executeUpdate(
                "update workspace_snippets set language='"
                    + language
                    + "' where id='"
                    + java
                    + "'"));
      assertThrows(
          SQLException.class,
          () ->
              statement.executeUpdate(
                  "update workspace_snippets set language='UNSUPPORTED' where id='" + java + "'"));
      try (var rows =
          statement.executeQuery(
              "select character_maximum_length from information_schema.columns where"
                  + " table_name='workspace_snippets' and column_name='language'")) {
        assertTrue(rows.next());
        assertEquals(64, rows.getInt(1));
      }
    }
  }
}
