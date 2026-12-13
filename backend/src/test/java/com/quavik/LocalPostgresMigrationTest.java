package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.Connection;
import java.sql.DriverManager;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** Explicitly opt-in; the URL guard permits only the disposable workspace QA database. */
@EnabledIfEnvironmentVariable(
    named = "QUAVIK_PG_QA_URL",
    matches = "jdbc:postgresql://127\\.0\\.0\\.1:55439/quavik_disposable_qa")
class LocalPostgresMigrationTest {
  @Test
  void allAvailableMigrationsValidateAndAreIdempotentOnRealPostgres() throws Exception {
    String url = System.getenv("QUAVIK_PG_QA_URL");
    assertEquals("jdbc:postgresql://127.0.0.1:55439/quavik_disposable_qa", url);
    String user = System.getenv("QUAVIK_PG_QA_USER");
    assertEquals("quavik_qa", user);
    String password = System.getenv("QUAVIK_PG_QA_PASSWORD");
    assertNotNull(password);
    var flyway = Flyway.configure().dataSource(url, user, password).load();
    int known = flyway.info().all().length;
    assertTrue(known >= 14, "The complete current migration set must be available");
    flyway.migrate();
    assertTrue(flyway.validateWithResult().validationSuccessful);
    assertEquals(known, flyway.info().applied().length);
    assertEquals(0, flyway.migrate().migrationsExecuted);
    try (var connection = DriverManager.getConnection(url, user, password);
        var statement = connection.createStatement()) {
      try (var rows = statement.executeQuery("select version(), current_database()")) {
        assertTrue(rows.next());
        assertTrue(rows.getString(1).startsWith("PostgreSQL"));
        assertEquals("quavik_disposable_qa", rows.getString(2));
      }
      try (var rows =
          statement.executeQuery(
              "select count(*) from information_schema.tables where table_schema='public' and"
                  + " table_name in"
                  + " ('accounts','content_versions','execution_jobs','workspace_lists','focus_sessions','aptitude_attempts','community_posts','support_tickets')")) {
        assertTrue(rows.next());
        assertEquals(8, rows.getInt(1));
      }
      verifyOwnedInterviewCascade(connection);
      verifyPrivateProfileInvariants(connection);
      verifyCuratedLibraryInvariants(connection, LibrarySubject.DSA);
      verifyCuratedLibraryInvariants(connection, LibrarySubject.SQL);
      verifyAptitudeSessionInvariants(connection);
    }
  }

  private void verifyAptitudeSessionInvariants(Connection connection) throws Exception {
    String owner = UUID.randomUUID().toString(), session = UUID.randomUUID().toString();
    String suffix = UUID.randomUUID().toString(),
        topic = "pg-topic-" + suffix,
        set = "pg-set-" + suffix,
        question = "pg-question-" + suffix;
    connection.setAutoCommit(false);
    try {
      execute(
          connection,
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values(?,?,?,'Disposable aptitude"
              + " QA','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)",
          owner,
          owner + "@example.test",
          "not-a-login-password");
      execute(
          connection,
          "insert into aptitude_questions(id,publication,sort_order,created_at)"
              + " values(?,'PUBLISHED',0,CURRENT_TIMESTAMP)",
          question);
      execute(
          connection,
          "insert into"
              + " aptitude_question_versions(question_id,version,title,section,topic,difficulty,minutes,prompt,answer_index,explanation,reviewed,created_at)"
              + " values(?,1,'Synthetic frozen question','LOGICAL','Assumptions','Easy',2,'Choose"
              + " the explicitly stated first option.',0,'The first option is"
              + " stated.',true,CURRENT_TIMESTAMP)",
          question);
      execute(connection, "update aptitude_questions set live_version=1 where id=?", question);
      execute(
          connection,
          "insert into"
              + " aptitude_practice_topics(id,section,title,summary,resource_markdown,sort_order,source_kind)"
              + " values(?,'LOGICAL','Disposable topic','Synthetic fixture','Original fixture"
              + " guide',0,'AUTHORED')",
          topic);
      execute(
          connection,
          "insert into aptitude_practice_sets(id,topic_id,sort_order,publication)"
              + " values(?,?,0,'PUBLISHED')",
          set,
          topic);
      execute(
          connection,
          "insert into"
              + " aptitude_practice_set_versions(set_id,version,title,description,section,topic_id,topic_title,mode,duration_seconds,reuses_question_pool,created_at)"
              + " values(?,1,'Disposable practice','Fixture','LOGICAL',?,'Disposable"
              + " topic','PRACTICE',120,false,CURRENT_TIMESTAMP)",
          set,
          topic);
      execute(connection, "update aptitude_practice_sets set current_version=1 where id=?", set);
      execute(
          connection,
          "insert into"
              + " aptitude_practice_set_questions(set_id,set_version,position,question_id,question_version)"
              + " values(?,1,0,?,1)",
          set,
          question);
      execute(
          connection,
          "insert into"
              + " aptitude_practice_sessions(id,account_id,set_id,set_version,client_request_id,status,elapsed_millis,active_since,created_at,updated_at)"
              + " values(?,?,?,1,'fixed-request','ACTIVE',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
          session,
          owner,
          set);
      execute(
          connection,
          "insert into"
              + " aptitude_practice_session_items(session_id,position,question_id,question_version)"
              + " values(?,0,?,1)",
          session,
          question);
      var savepoint = connection.setSavepoint();
      assertEquals(
          "23503",
          assertThrows(
                  java.sql.SQLException.class,
                  () ->
                      execute(
                          connection,
                          "update aptitude_practice_session_items set question_version=2 where"
                              + " session_id=?",
                          session))
              .getSQLState());
      connection.rollback(savepoint);
      savepoint = connection.setSavepoint();
      assertEquals(
          "23505",
          assertThrows(
                  java.sql.SQLException.class,
                  () ->
                      execute(
                          connection,
                          "insert into"
                              + " aptitude_practice_sessions(id,account_id,set_id,set_version,client_request_id,status,elapsed_millis,active_since,created_at,updated_at)"
                              + " values(?,?,?,1,'fixed-request','ACTIVE',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                          UUID.randomUUID().toString(),
                          owner,
                          set))
              .getSQLState());
      connection.rollback(savepoint);
      savepoint = connection.setSavepoint();
      assertEquals(
          "23514",
          assertThrows(
                  java.sql.SQLException.class,
                  () ->
                      execute(
                          connection,
                          "update aptitude_practice_session_items set selected_option=4 where"
                              + " session_id=?",
                          session))
              .getSQLState());
      connection.rollback(savepoint);
      savepoint = connection.setSavepoint();
      assertEquals(
          "23503",
          assertThrows(
                  java.sql.SQLException.class,
                  () ->
                      execute(
                          connection,
                          "update aptitude_practice_sets set current_version=2 where id=?",
                          set))
              .getSQLState());
      connection.rollback(savepoint);
      execute(connection, "delete from accounts where id=?", owner);
      try (var query =
          connection.prepareStatement(
              "select count(*) from aptitude_practice_session_items where session_id=?")) {
        query.setString(1, session);
        try (var rows = query.executeQuery()) {
          assertTrue(rows.next());
          assertEquals(0, rows.getInt(1));
        }
      }
    } finally {
      connection.rollback();
      connection.setAutoCommit(true);
    }
  }

  private void verifyCuratedLibraryInvariants(Connection connection, LibrarySubject subject)
      throws Exception {
    String prefix = subject.tablePrefix();
    String problem = "pg-problem-" + UUID.randomUUID(),
        folder = "pg-folder-" + UUID.randomUUID(),
        owner = UUID.randomUUID().toString();
    connection.setAutoCommit(false);
    try {
      execute(
          connection,
          "insert into "
              + prefix
              + "problems(id,publication,created_at) values(?,'DRAFT',CURRENT_TIMESTAMP)",
          problem);
      execute(
          connection,
          "insert into"
              + " "
              + prefix
              + "problem_versions(problem_id,version,title,source,url,topic,difficulty,minutes,created_at)"
              + " values(?,1,'Synthetic"
              + " metadata','LEETCODE','https://leetcode.com/problems/two-sum/','Arrays','Easy',20,CURRENT_TIMESTAMP)",
          problem);
      execute(
          connection,
          "update " + prefix + "problems set live_version=1,publication='PUBLISHED' where id=?",
          problem);
      try (var query =
          connection.prepareStatement(
              "select source_premium from " + prefix + "problem_versions where problem_id=?")) {
        query.setString(1, problem);
        try (var row = query.executeQuery()) {
          assertTrue(row.next());
          assertFalse(row.getBoolean(1));
          assertFalse(row.wasNull());
        }
      }
      var savepoint = connection.setSavepoint();
      var invalidVersion =
          assertThrows(
              java.sql.SQLException.class,
              () ->
                  execute(
                      connection,
                      "update " + prefix + "problems set live_version=2 where id=?",
                      problem));
      assertEquals("23503", invalidVersion.getSQLState());
      connection.rollback(savepoint);
      execute(
          connection,
          "insert into "
              + prefix
              + "folders(slug,publication,created_at)"
              + " values(?,'DRAFT',CURRENT_TIMESTAMP)",
          folder);
      execute(
          connection,
          "insert into"
              + " "
              + prefix
              + "folder_versions(folder_slug,version,title,summary,access,illustrative,created_at)"
              + " values(?,1,'Synthetic collection','Owned PostgreSQL"
              + " fixture','FREE',false,CURRENT_TIMESTAMP)",
          folder);
      execute(
          connection,
          "insert into "
              + prefix
              + "folder_sections(folder_slug,folder_version,id,title,position)"
              + " values(?,1,'first','First',0)",
          folder);
      execute(
          connection,
          "insert into"
              + " "
              + prefix
              + "folder_entries(folder_slug,folder_version,section_id,problem_id,position)"
              + " values(?,1,'first',?,0)",
          folder,
          problem);
      savepoint = connection.setSavepoint();
      var duplicate =
          assertThrows(
              java.sql.SQLException.class,
              () ->
                  execute(
                      connection,
                      "insert into"
                          + " "
                          + prefix
                          + "folder_entries(folder_slug,folder_version,section_id,problem_id,position)"
                          + " values(?,1,'first',?,1)",
                      folder,
                      problem));
      assertEquals("23505", duplicate.getSQLState());
      connection.rollback(savepoint);
      execute(
          connection,
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values(?,?,?,'Synthetic library"
              + " QA','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)",
          owner,
          owner + "@example.test",
          "not-a-login-password");
      execute(
          connection,
          "insert into"
              + " "
              + prefix
              + "problem_progress(account_id,problem_id,problem_version,status,updated_at)"
              + " values(?,?,1,'SELF_COMPLETED',CURRENT_TIMESTAMP)",
          owner,
          problem);
      execute(
          connection,
          "insert into "
              + prefix
              + "problem_bookmarks(account_id,problem_id,created_at)"
              + " values(?,?,CURRENT_TIMESTAMP)",
          owner,
          problem);
      savepoint = connection.setSavepoint();
      var fabricated =
          assertThrows(
              java.sql.SQLException.class,
              () ->
                  execute(
                      connection,
                      "update "
                          + prefix
                          + "problem_progress set status='VERIFIED' where account_id=?",
                      owner));
      assertEquals("23514", fabricated.getSQLState());
      connection.rollback(savepoint);
      execute(connection, "delete from accounts where id=?", owner);
      assertEquals(
          0,
          count(
              connection,
              "select count(*) from " + prefix + "problem_progress where account_id=?",
              owner));
      assertEquals(
          0,
          count(
              connection,
              "select count(*) from " + prefix + "problem_bookmarks where account_id=?",
              owner));
      assertEquals(
          1, count(connection, "select count(*) from " + prefix + "problems where id=?", problem));
      assertEquals(
          1,
          count(
              connection,
              "select count(*) from " + prefix + "folder_entries where folder_slug=?",
              folder));
    } finally {
      connection.rollback();
      connection.setAutoCommit(true);
    }
  }

  private void verifyPrivateProfileInvariants(Connection connection) throws Exception {
    String first = UUID.randomUUID().toString(), second = UUID.randomUUID().toString();
    connection.setAutoCommit(false);
    try {
      for (String account : new String[] {first, second}) {
        execute(
            connection,
            "insert into"
                + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
                + " values(?,?,?,'Synthetic profile"
                + " QA','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)",
            account,
            account + "@example.test",
            "not-a-login-password");
        execute(
            connection,
            "insert into learner_profiles(account_id,updated_at) values(?,CURRENT_TIMESTAMP)",
            account);
      }
      try (var statement =
          connection.prepareStatement(
              "select version,handle,is_public,show_activity,show_stats from learner_profiles where"
                  + " account_id=?")) {
        statement.setString(1, first);
        try (var rows = statement.executeQuery()) {
          assertTrue(rows.next());
          assertEquals(0, rows.getInt("version"));
          assertNull(rows.getString("handle"));
          assertFalse(rows.getBoolean("is_public"));
          assertFalse(rows.getBoolean("show_activity"));
          assertFalse(rows.getBoolean("show_stats"));
        }
      }
      String handle = "qa-" + UUID.randomUUID().toString().substring(0, 16);
      execute(connection, "update learner_profiles set handle=? where account_id=?", handle, first);
      var savepoint = connection.setSavepoint();
      var duplicate =
          assertThrows(
              java.sql.SQLException.class,
              () ->
                  execute(
                      connection,
                      "update learner_profiles set handle=? where account_id=?",
                      handle,
                      second));
      assertEquals("23505", duplicate.getSQLState());
      connection.rollback(savepoint);
      savepoint = connection.setSavepoint();
      var missingHandle =
          assertThrows(
              java.sql.SQLException.class,
              () ->
                  execute(
                      connection,
                      "update learner_profiles set is_public=true where account_id=?",
                      second));
      assertEquals("23514", missingHandle.getSQLState());
      connection.rollback(savepoint);
      execute(connection, "delete from accounts where id=?", first);
      assertEquals(
          0, count(connection, "select count(*) from learner_profiles where account_id=?", first));
      assertEquals(
          1, count(connection, "select count(*) from learner_profiles where account_id=?", second));
    } finally {
      connection.rollback();
      connection.setAutoCommit(true);
    }
  }

  private void verifyOwnedInterviewCascade(Connection connection) throws Exception {
    String account = UUID.randomUUID().toString();
    connection.setAutoCommit(false);
    try {
      execute(
          connection,
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values(?,?,?,'Synthetic PG cascade"
              + " QA','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)",
          account,
          account + "@example.test",
          "not-a-login-password");
      execute(
          connection,
          "insert into interview_ai_daily_usage(account_id,usage_day,requests,reserved_tokens)"
              + " values(?,CURRENT_DATE,1,100)",
          account);
      String first = UUID.randomUUID().toString();
      graph(connection, account, first);
      execute(
          connection, "delete from interview_sessions where id=? and account_id=?", first, account);
      for (String table :
          new String[] {
            "interview_questions",
            "interview_drafts",
            "interview_turns",
            "interview_camera_summaries"
          }) {
        assertEquals(
            0,
            count(connection, "select count(*) from " + table + " where session_id=?", first),
            table + " must cascade on session deletion");
      }
      assertEquals(1, count(connection, "select count(*) from accounts where id=?", account));
      String second = UUID.randomUUID().toString();
      graph(connection, account, second);
      execute(connection, "delete from accounts where id=?", account);
      assertEquals(
          0, count(connection, "select count(*) from interview_sessions where id=?", second));
      for (String table :
          new String[] {
            "interview_questions",
            "interview_drafts",
            "interview_turns",
            "interview_camera_summaries"
          }) {
        assertEquals(
            0,
            count(connection, "select count(*) from " + table + " where session_id=?", second),
            table + " must cascade on account deletion");
      }
      assertEquals(
          0,
          count(
              connection,
              "select count(*) from interview_ai_daily_usage where account_id=?",
              account));
    } finally {
      connection.rollback();
      connection.setAutoCommit(true);
    }
  }

  private void graph(Connection connection, String account, String session) throws Exception {
    execute(
        connection,
        "insert into"
            + " interview_sessions(id,account_id,title,mode,track,status,max_turns,turn_count,ai_consent,camera_telemetry_consent,created_at,updated_at)"
            + " values(?,?,'Synthetic cascade"
            + " fixture','GUIDED','JAVA','ACTIVE',1,1,false,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
        session,
        account);
    execute(
        connection,
        "insert into"
            + " interview_questions(session_id,position,question_id,topic,prompt,rubric,model_answer,origin)"
            + " values(?,0,'qa-cascade','Java','Synthetic question','[]','Synthetic"
            + " example','AUTHORED')",
        session);
    execute(
        connection,
        "insert into"
            + " interview_turns(id,session_id,position,client_request_id,request_hash,answer,code,status,provenance,created_at,finished_at)"
            + " values(?,?,0,?,?,'Synthetic"
            + " answer','','REVIEWED','GUIDED_SELF_REVIEW',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
        UUID.randomUUID().toString(),
        session,
        UUID.randomUUID().toString(),
        "0".repeat(64));
    execute(
        connection,
        "insert into interview_drafts(session_id,answer,code,updated_at) values(?,'Synthetic"
            + " draft','',CURRENT_TIMESTAMP)",
        session);
    execute(
        connection,
        "insert into"
            + " interview_camera_summaries(session_id,samples,face_present_samples,multiple_faces_samples,away_samples,movement_events,duration_seconds,updated_at)"
            + " values(?,0,0,0,0,0,0,CURRENT_TIMESTAMP)",
        session);
  }

  private void execute(Connection connection, String sql, Object... parameters) throws Exception {
    try (var statement = connection.prepareStatement(sql)) {
      for (int index = 0; index < parameters.length; index++)
        statement.setObject(index + 1, parameters[index]);
      statement.executeUpdate();
    }
  }

  private int count(Connection connection, String sql, Object parameter) throws Exception {
    try (var statement = connection.prepareStatement(sql)) {
      statement.setObject(1, parameter);
      try (var result = statement.executeQuery()) {
        assertTrue(result.next());
        return result.getInt(1);
      }
    }
  }
}
