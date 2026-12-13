package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.DriverManager;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class SessionUpgradeMigrationTest {
  @Test
  void majorUpgradeSignsOutOldSessionsAndPreservesLearningData() throws Exception {
    String url =
        "jdbc:h2:mem:session-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    var old = Flyway.configure().dataSource(url, "sa", "").target("5").load();
    assertEquals(5, old.migrate().migrationsExecuted);
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      statement.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('upgrade-account','upgrade@example.test','not-a-login-hash','Upgrade"
              + " learner','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into content_items(id,current_version,publication,sort_order,created_at)"
              + " values('upgrade-lesson',1,'PUBLISHED',1,CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into"
              + " content_versions(content_id,version,kind,title,topic,difficulty,minutes,access,summary,body,payload,created_at)"
              + " values('upgrade-lesson',1,'LESSON','Upgrade"
              + " lesson','Testing','Easy',20,'FREE','Summary','Original"
              + " lesson','{}',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into notes(id,account_id,content_id,text,updated_at)"
              + " values('upgrade-note','upgrade-account','upgrade-lesson','Keep this private"
              + " note',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into code_drafts(account_id,content_id,content_version,code,updated_at)"
              + " values('upgrade-account','upgrade-lesson',1,'Keep this"
              + " draft',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into"
              + " planner_tasks(id,account_id,content_id,scheduled_date,minutes,status,manual,created_at)"
              + " values('upgrade-task','upgrade-account','upgrade-lesson',DATE"
              + " '2026-11-04',20,'COMPLETED',true,CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into"
              + " spring_session(primary_id,session_id,creation_time,last_access_time,max_inactive_interval,expiry_time,principal_name)"
              + " values('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222',1,1,28800,999999999,'upgrade-account')");
      try (var insert =
          connection.prepareStatement(
              "insert into"
                  + " spring_session_attributes(session_primary_id,attribute_name,attribute_bytes)"
                  + " values('11111111-1111-1111-1111-111111111111','SPRING_SECURITY_CONTEXT',?)")) {
        insert.setBytes(1, new byte[] {1, 2, 3});
        insert.executeUpdate();
      }
    }
    var upgraded = Flyway.configure().dataSource(url, "sa", "").load();
    int pending = upgraded.info().pending().length;
    assertTrue(pending >= 1);
    assertEquals(pending, upgraded.migrate().migrationsExecuted);
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      for (String table : java.util.List.of("spring_session", "spring_session_attributes"))
        try (var rows = statement.executeQuery("select count(*) from " + table)) {
          assertTrue(rows.next());
          assertEquals(0, rows.getInt(1));
        }
      for (String table :
          java.util.List.of(
              "accounts", "content_versions", "notes", "code_drafts", "planner_tasks"))
        try (var rows = statement.executeQuery("select count(*) from " + table)) {
          assertTrue(rows.next());
          assertEquals(1, rows.getInt(1));
        }
      try (var rows = statement.executeQuery("select text from notes where id='upgrade-note'")) {
        assertTrue(rows.next());
        assertEquals("Keep this private note", rows.getString(1));
      }
    }
    assertEquals(0, upgraded.migrate().migrationsExecuted);
  }
}
