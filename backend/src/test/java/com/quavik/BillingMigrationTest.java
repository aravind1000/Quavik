package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class BillingMigrationTest {
  @Test
  void version23OrdersPricesAndEntitlementsSurviveRazorpayMigration() throws Exception {
    String url =
        "jdbc:h2:mem:billing-upgrade-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure()
        .dataSource(url, "sa", "")
        .locations("classpath:db/migration")
        .target("23")
        .load()
        .migrate();
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var sql = connection.createStatement()) {
      sql.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('owner','owner@fixture.test','unchanged-hash','Original"
              + " owner','UTC','LEARNER',true,false,current_timestamp)");
      sql.executeUpdate(
          "insert into products(id,title,price_minor,currency) values('incident-pack','Original"
              + " custom pack',20000,'USD')");
      sql.executeUpdate(
          "insert into"
              + " payment_orders(id,account_id,product_id,provider_session,provider_payment,state,price_minor,currency,product_title,created_at)"
              + " values('legacy','owner','incident-pack','old-checkout','old-payment','PAID',1900,'EUR','Frozen"
              + " historical title',current_timestamp)");
      sql.executeUpdate(
          "insert into entitlements(account_id,product_id,source_order,active,updated_at)"
              + " values('owner','incident-pack','legacy',true,current_timestamp)");
    }
    var flyway =
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").load();
    int pending = flyway.info().pending().length;
    assertTrue(pending >= 1, "The Razorpay migration must still be pending after V23");
    assertEquals(pending, flyway.migrate().migrationsExecuted);
    assertTrue(flyway.validateWithResult().validationSuccessful);
    assertEquals(0, flyway.migrate().migrationsExecuted);
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var sql = connection.createStatement()) {
      try (var r =
          sql.executeQuery(
              "select o.*,e.active from payment_orders o join entitlements e on"
                  + " e.source_order=o.id")) {
        assertTrue(r.next());
        assertEquals("LEGACY", r.getString("provider"));
        assertEquals("LEGACY", r.getString("provider_mode"));
        assertEquals("old-checkout", r.getString("provider_session"));
        assertEquals("old-payment", r.getString("provider_payment"));
        assertEquals(1900, r.getInt("price_minor"));
        assertEquals("EUR", r.getString("currency"));
        assertEquals("Frozen historical title", r.getString("product_title"));
        assertTrue(r.getBoolean("active"));
      }
      try (var r = sql.executeQuery("select price_minor from products where id='incident-pack'")) {
        assertTrue(r.next());
        assertEquals(20000, r.getInt(1));
      }
      try (var r = sql.executeQuery("select password_hash from accounts where id='owner'")) {
        assertTrue(r.next());
        assertEquals("unchanged-hash", r.getString(1));
      }
    }
  }
}
