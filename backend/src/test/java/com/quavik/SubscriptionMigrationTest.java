package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class SubscriptionMigrationTest {
  @Test
  void version28GrandfatheredOrdersAccessAndRunningFocusSurviveVersion29() throws Exception {
    String url =
        "jdbc:h2:mem:subscription-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("28").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('owner','retained@fixture.test','original-hash','Retained"
              + " owner','UTC','LEARNER',true,false,current_timestamp)");
      s.executeUpdate(
          "insert into"
              + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,created_at,provider,provider_mode)"
              + " values('old-order','owner','quavik-plus','PAID',149900,'INR','Original frozen"
              + " Plus',current_timestamp,'RAZORPAY','TEST')");
      s.executeUpdate(
          "insert into entitlements(account_id,product_id,source_order,active,updated_at)"
              + " values('owner','quavik-plus','old-order',true,current_timestamp)");
      s.executeUpdate(
          "insert into"
              + " focus_sessions(id,account_id,active_account_id,label,planned_minutes,status,timezone,study_date,started_at,running_since,updated_at,limit_plan_id,max_minutes_at_start,starts_per_day_at_start)"
              + " values('old-timer','owner','owner','Existing 90 minute"
              + " timer',90,'RUNNING','UTC',DATE"
              + " '2026-11-15',current_timestamp,current_timestamp,current_timestamp,'quavik-plus',90,12)");
    }
    var f = Flyway.configure().dataSource(url, "sa", "").target("29").load();
    assertEquals(1, f.migrate().migrationsExecuted);
    assertTrue(f.validateWithResult().validationSuccessful);
    assertEquals(0, f.migrate().migrationsExecuted);
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      try (var r =
          s.executeQuery(
              "select o.price_minor,o.currency,o.product_title,e.active,a.password_hash from"
                  + " payment_orders o join entitlements e on e.source_order=o.id join accounts a"
                  + " on a.id=o.account_id where o.id='old-order'")) {
        assertTrue(r.next());
        assertEquals(149900, r.getInt(1));
        assertEquals("INR", r.getString(2));
        assertEquals("Original frozen Plus", r.getString(3));
        assertTrue(r.getBoolean(4));
        assertEquals("original-hash", r.getString(5));
      }
      try (var r =
          s.executeQuery(
              "select planned_minutes,max_minutes_at_start,starts_per_day_at_start,status from"
                  + " focus_sessions where id='old-timer'")) {
        assertTrue(r.next());
        assertEquals(90, r.getInt(1));
        assertEquals(90, r.getInt(2));
        assertEquals(12, r.getInt(3));
        assertEquals("RUNNING", r.getString(4));
      }
      try (var r =
          s.executeQuery(
              "select count(*) from subscription_offers o join subscription_offer_versions v on"
                  + " v.offer_id=o.id and v.version=o.current_version")) {
        assertTrue(r.next());
        assertEquals(6, r.getInt(1));
      }
      try (var r = s.executeQuery("select count(*) from plan_subscriptions")) {
        assertTrue(r.next());
        assertEquals(0, r.getInt(1));
      }
      try (var r = s.executeQuery("select count(*) from subscription_provider_plans")) {
        assertTrue(r.next());
        assertEquals(0, r.getInt(1));
      }
    }
  }
}
