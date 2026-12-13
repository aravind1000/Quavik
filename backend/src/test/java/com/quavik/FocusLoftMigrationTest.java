package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class FocusLoftMigrationTest {
  @Test
  void version27PrivateTimersAndLegacyPricesSurviveAndRerunIsIdempotent() throws Exception {
    String url =
        "jdbc:h2:mem:focus-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("27").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('owner','retained@fixture.test','retained-hash','Retained"
              + " learner','Pacific/Kiritimati','LEARNER',true,false,current_timestamp)");
      s.executeUpdate(
          "insert into products(id,title,price_minor,currency) values('incident-pack','Retained"
              + " custom price',20000,'USD')");
      s.executeUpdate(
          "insert into"
              + " focus_sessions(id,account_id,active_account_id,label,planned_minutes,status,timezone,study_date,started_at,running_since,updated_at)"
              + " values('retained','owner','owner','Original 120 minute"
              + " timer',120,'RUNNING','Pacific/Kiritimati',DATE"
              + " '2026-11-16',current_timestamp,current_timestamp,current_timestamp)");
    }
    var f = Flyway.configure().dataSource(url, "sa", "").target("29").load();
    assertEquals(2, f.migrate().migrationsExecuted);
    assertTrue(f.validateWithResult().validationSuccessful);
    assertEquals(0, f.migrate().migrationsExecuted);
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      try (var r = s.executeQuery("select * from focus_sessions where id='retained'")) {
        assertTrue(r.next());
        assertEquals("RUNNING", r.getString("status"));
        assertEquals("owner", r.getString("active_account_id"));
        assertEquals("Original 120 minute timer", r.getString("label"));
        assertEquals(120, r.getInt("planned_minutes"));
        assertEquals(120, r.getInt("max_minutes_at_start"));
        assertEquals(24, r.getInt("starts_per_day_at_start"));
        assertEquals("2026-11-16", r.getDate("study_date").toString());
        assertEquals("NOT_RECORDED", r.getString("outcome"));
        assertNull(r.getString("client_request_id"));
      }
      try (var r =
          s.executeQuery("select price_minor,currency from products where id='incident-pack'")) {
        assertTrue(r.next());
        assertEquals(20000, r.getInt(1));
        assertEquals("USD", r.getString(2));
      }
      try (var r = s.executeQuery("select count(*) from plan_tiers")) {
        assertTrue(r.next());
        assertEquals(3, r.getInt(1));
      }
      try (var r = s.executeQuery("select password_hash from accounts where id='owner'")) {
        assertTrue(r.next());
        assertEquals("retained-hash", r.getString(1));
      }
      assertThrows(
          SQLException.class,
          () ->
              s.executeUpdate(
                  "insert into"
                      + " focus_routines(id,account_id,name,planned_minutes,break_minutes,notes,created_at,updated_at)"
                      + " values('foreign','missing','Blocked',25,5,'',current_timestamp,current_timestamp)"));
    }
  }
}
