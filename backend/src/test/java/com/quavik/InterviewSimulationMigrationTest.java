package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class InterviewSimulationMigrationTest {
  @Test
  void v20LeavesLegacySessionsAndSubmittedEvidenceUnchanged() throws Exception {
    String url =
        "jdbc:h2:mem:simulation-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("19").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('legacy-owner','legacy@example.test','preserved-hash','Legacy"
              + " learner','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " interview_sessions(id,account_id,title,mode,track,status,max_turns,turn_count,ai_consent,camera_telemetry_consent,created_at,updated_at)"
              + " values('legacy-session','legacy-owner','Legacy saved"
              + " session','GUIDED','JAVA','PAUSED',2,0,false,false,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " interview_questions(session_id,position,question_id,topic,prompt,rubric,model_answer,origin)"
              + " values('legacy-session',0,'old-question','Java','Original prompt','[]','Original"
              + " reference','AUTHORED')");
      s.executeUpdate(
          "insert into interview_drafts(session_id,answer,code,updated_at)"
              + " values('legacy-session','Preserved answer','Preserved private"
              + " source',CURRENT_TIMESTAMP)");
    }
    var upgraded = Flyway.configure().dataSource(url, "sa", "").target("20").load();
    assertEquals(1, upgraded.migrate().migrationsExecuted);
    assertEquals(0, upgraded.migrate().migrationsExecuted);
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      try (var r =
          s.executeQuery(
              "select i.title,i.status,i.max_turns,d.answer,d.code,a.password_hash,q.model_answer"
                  + " from interview_sessions i join interview_drafts d on d.session_id=i.id join"
                  + " accounts a on a.id=i.account_id join interview_questions q on"
                  + " q.session_id=i.id where i.id='legacy-session'")) {
        assertTrue(r.next());
        assertEquals("Legacy saved session", r.getString(1));
        assertEquals("PAUSED", r.getString(2));
        assertEquals(2, r.getInt(3));
        assertEquals("Preserved answer", r.getString(4));
        assertEquals("Preserved private source", r.getString(5));
        assertEquals("preserved-hash", r.getString(6));
        assertEquals("Original reference", r.getString(7));
      }
      try (var r = s.executeQuery("select count(*) from interview_simulations")) {
        assertTrue(r.next());
        assertEquals(0, r.getInt(1));
      }
    }
  }
}
