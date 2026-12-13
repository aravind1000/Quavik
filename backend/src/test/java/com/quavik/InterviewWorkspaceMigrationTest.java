package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class InterviewWorkspaceMigrationTest {
  @Test
  void v19PreservesHistoricalSessionDraftTurnAndPasswordAndCreatesEmptyWorkspace()
      throws Exception {
    String url =
        "jdbc:h2:mem:interview-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("18").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('owner','retained@example.test','unchanged-hash','Retained"
              + " learner','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " interview_sessions(id,account_id,title,mode,track,status,max_turns,turn_count,ai_consent,camera_telemetry_consent,created_at,updated_at)"
              + " values('session','owner','Retained"
              + " interview','GUIDED','JAVA','ACTIVE',2,1,false,false,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " interview_questions(session_id,position,question_id,topic,prompt,rubric,model_answer,origin)"
              + " values('session',0,'old-question','Java','Original prompt','[]','Protected"
              + " discussion','AUTHORED')");
      s.executeUpdate(
          "insert into interview_drafts(session_id,answer,code,updated_at) values('session','My"
              + " exact draft','class Main {}',CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " interview_turns(id,session_id,position,client_request_id,request_hash,answer,code,status,provenance,created_at,finished_at)"
              + " values('turn','session',0,'request','hash','Original immutable answer','Original"
              + " immutable"
              + " code','REVIEWED','GUIDED_SELF_REVIEW',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
    }
    var latest = Flyway.configure().dataSource(url, "sa", "").target("19").load();
    assertEquals(1, latest.migrate().migrationsExecuted);
    assertEquals(0, latest.migrate().migrationsExecuted);
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      try (var row =
          s.executeQuery(
              "select answer,code,workspace_version from interview_turns where id='turn'")) {
        assertTrue(row.next());
        assertEquals("Original immutable answer", row.getString(1));
        assertEquals("Original immutable code", row.getString(2));
        assertNull(row.getObject(3));
      }
      try (var row =
          s.executeQuery(
              "select d.answer,d.code,a.password_hash,w.version,w.notes from interview_drafts d"
                  + " join interview_sessions i on i.id=d.session_id join accounts a on"
                  + " a.id=i.account_id join interview_workspace_versions w on w.session_id=i.id"
                  + " where i.id='session'")) {
        assertTrue(row.next());
        assertEquals("My exact draft", row.getString(1));
        assertEquals("class Main {}", row.getString(2));
        assertEquals("unchanged-hash", row.getString(3));
        assertEquals(0, row.getInt(4));
        assertEquals("", row.getString(5));
        assertFalse(row.next());
      }
      s.executeUpdate("delete from accounts where id='owner'");
      try (var row = s.executeQuery("select count(*) from interview_workspace_versions")) {
        assertTrue(row.next());
        assertEquals(0, row.getInt(1));
      }
    }
  }
}
