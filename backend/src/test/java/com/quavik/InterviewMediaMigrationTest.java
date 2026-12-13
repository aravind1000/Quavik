package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class InterviewMediaMigrationTest {
  @Test
  void version29EvidenceBalancesPendingQuotesAndAuthoredOffersSurviveVersion30() throws Exception {
    String url =
        "jdbc:h2:mem:media-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("29").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('owner','fixture@example.test','retained-hash','Retained"
              + " owner','UTC','LEARNER',true,false,current_timestamp)");
      s.executeUpdate(
          "insert into"
              + " ai_interview_sessions(id,account_id,title,status,setup_json,blueprint_json,created_at,updated_at,create_key,create_hash)"
              + " values('session','owner','Retained"
              + " room','PAUSED','{\"typingAccommodation\":true}','{}',current_timestamp,current_timestamp,'original-request','original-hash')");
      s.executeUpdate(
          "insert into"
              + " ai_interview_rounds(id,session_id,position,title,status,max_seconds,current_question,rubric_json,task_json,active_seconds,question_count)"
              + " values('round','session',0,'Retained round','PAUSED',900,'Original"
              + " question','[]','{}',123,4)");
      s.executeUpdate(
          "insert into"
              + " ai_interview_events(id,session_id,round_id,sequence_no,kind,role,text_content,payload,created_at)"
              + " values('event','session','round',1,'TRANSCRIPT_FINAL','LEARNER','Original saved"
              + " answer','{}',current_timestamp)");
      s.executeUpdate(
          "insert into"
              + " interview_credit_lots(id,account_id,source_kind,source_key,granted_seconds,provider_mode,created_at)"
              + " values('lot','owner','WELCOME','verified-once',900,'NONE',current_timestamp)");
      s.executeUpdate(
          "insert into"
              + " interview_credit_ledger(id,account_id,lot_id,kind,amount_seconds,reference_kind,reference_id,created_at)"
              + " values('ledger','owner','lot','GRANT',900,'WELCOME','welcome-retained',current_timestamp)");
      for (String id : List.of("practice-15-test", "practice-45-test")) {
        boolean edited = id.equals("practice-45-test");
        s.executeUpdate(
            "insert into products(id,title,price_minor,currency) values('ai-credit-"
                + id
                + "','Original price',"
                + (edited ? 24900 : 9900)
                + ",'INR')");
        s.executeUpdate(
            "insert into"
                + " interview_credit_packs(id,product_id,description,credit_seconds,provider_mode,enabled,edit_version,created_at,updated_at)"
                + " values('"
                + id
                + "','ai-credit-"
                + id
                + "','Retained offer',"
                + (edited ? 2700 : 900)
                + ",'TEST',true,"
                + (edited ? 1 : 0)
                + ",current_timestamp,current_timestamp)");
      }
      s.executeUpdate(
          "insert into"
              + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,provider,provider_mode,created_at)"
              + " values('order','owner','ai-credit-practice-15-test','PENDING',9900,'INR','Original"
              + " frozen15','RAZORPAY','TEST',current_timestamp)");
      s.executeUpdate(
          "insert into"
              + " interview_credit_order_packs(order_id,pack_id,pack_version,credit_seconds,created_at)"
              + " values('order','practice-15-test',0,900,current_timestamp)");
    }
    var flyway = Flyway.configure().dataSource(url, "sa", "").load();
    assertEquals(1, flyway.migrate().migrationsExecuted);
    assertEquals(0, flyway.migrate().migrationsExecuted);
    assertTrue(flyway.validateWithResult().validationSuccessful);
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      try (var r =
          s.executeQuery(
              "select media_policy,setup_json,password_hash from ai_interview_sessions join"
                  + " accounts on accounts.id=account_id")) {
        assertTrue(r.next());
        assertEquals("LEGACY_OPTIONAL", r.getString(1));
        assertEquals("{\"typingAccommodation\":true}", r.getString(2));
        assertEquals("retained-hash", r.getString(3));
      }
      try (var r =
          s.executeQuery(
              "select active_seconds,current_question,question_count from ai_interview_rounds")) {
        assertTrue(r.next());
        assertEquals(123, r.getInt(1));
        assertEquals("Original question", r.getString(2));
        assertEquals(4, r.getInt(3));
      }
      try (var r = s.executeQuery("select text_content from ai_interview_events")) {
        assertTrue(r.next());
        assertEquals("Original saved answer", r.getString(1));
      }
      try (var r =
          s.executeQuery(
              "select granted_seconds,amount_seconds from interview_credit_lots join"
                  + " interview_credit_ledger on lot_id=interview_credit_lots.id")) {
        assertTrue(r.next());
        assertEquals(900, r.getInt(1));
        assertEquals(900, r.getInt(2));
      }
      try (var r =
          s.executeQuery(
              "select p.id,p.enabled,p.edit_version from interview_credit_packs p order by id")) {
        assertTrue(r.next());
        assertEquals("practice-15-test", r.getString(1));
        assertFalse(r.getBoolean(2));
        assertTrue(r.next());
        assertEquals("practice-45-test", r.getString(1));
        assertTrue(r.getBoolean(2));
        assertEquals(1, r.getInt(3));
      }
      try (var r = s.executeQuery("select welcome_credits from interview_credit_policy")) {
        assertTrue(r.next());
        assertEquals(30, r.getInt(1));
      }
      try (var r =
          s.executeQuery(
              "select o.state,o.price_minor,p.credit_seconds from payment_orders o join"
                  + " interview_credit_order_packs p on p.order_id=o.id")) {
        assertTrue(r.next());
        assertEquals("PENDING", r.getString(1));
        assertEquals(9900, r.getInt(2));
        assertEquals(900, r.getInt(3));
      }
    }
  }

  @Test
  void editedWelcomePolicyIsNotOverwritten() throws Exception {
    String url =
        "jdbc:h2:mem:media-policy-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("29").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate("update interview_credit_policy set welcome_credits=20,version=1 where id=1");
    }
    Flyway.configure().dataSource(url, "sa", "").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement();
        var r = s.executeQuery("select welcome_credits,version from interview_credit_policy")) {
      assertTrue(r.next());
      assertEquals(20, r.getInt(1));
      assertEquals(1, r.getInt(2));
    }
  }
}
