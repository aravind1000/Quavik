package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.Connection;
import java.sql.DriverManager;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

class BrandRenameMigrationTest {
  private String database() {
    return "jdbc:h2:mem:brand-rename-"
        + UUID.randomUUID()
        + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
  }

  private Flyway flyway(String url) {
    // This regression isolates the V16 rename; all-current migrations have
    // separate PostgreSQL and application-context coverage.
    return Flyway.configure().dataSource(url, "sa", "").target("16").load();
  }

  private void account(Connection connection, String id, String email, String hash)
      throws Exception {
    try (var insert =
        connection.prepareStatement(
            "insert into"
                + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
                + " values(?,?,?,'Retained"
                + " learner','Asia/Kolkata','LEARNER',true,false,CURRENT_TIMESTAMP)")) {
      insert.setString(1, id);
      insert.setString(2, email);
      insert.setString(3, hash);
      insert.executeUpdate();
    }
  }

  @Test
  void renamePreservesIdentityPasswordAndLearningEvidenceWhileUpdatingManagedBranding()
      throws Exception {
    String url = database();
    assertEquals(
        15,
        Flyway.configure()
            .dataSource(url, "sa", "")
            .target("15")
            .load()
            .migrate()
            .migrationsExecuted);
    var passwords = new BCryptPasswordEncoder(4);
    String hash = passwords.encode("LearnLogicRally!2026");
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      account(connection, "retained-learner", "learner@logicrally.local", hash);
      account(connection, "ordinary-learner", "owner@example.test", "ordinary-hash");
      statement.executeUpdate(
          "insert into content_items(id,current_version,publication,sort_order,created_at)"
              + " values('historical-problem',1,'PUBLISHED',0,CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into"
              + " content_versions(content_id,version,kind,title,topic,difficulty,minutes,access,summary,body,payload,created_at)"
              + " values('historical-problem',1,'DSA','Historical"
              + " problem','Arrays','Easy',20,'FREE','Original evidence','Original"
              + " edition','{\"name\":\"LogicRally\"}',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into notes(id,account_id,content_id,text,updated_at)"
              + " values('retained-note','retained-learner','historical-problem','LogicRally"
              + " private notes must remain exact',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into code_drafts(account_id,content_id,content_version,code,updated_at)"
              + " values('retained-learner','historical-problem',1,'// LogicRally retained"
              + " source',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into progress(account_id,content_id,content_version,status,updated_at)"
              + " values('retained-learner','historical-problem',1,'SELF_COMPLETED',CURRENT_TIMESTAMP)");
      statement.executeUpdate(
          "insert into products(id,title,price_minor,currency) values('incident-pack','Owner"
              + " price',20000,'USD')");
      statement.executeUpdate(
          "update products set title='Company curriculum',price_minor=3700,currency='INR'"
              + " where id='company-pass'");
      statement.executeUpdate(
          "update studio_site_settings set brand_name='LogicRally',hero_headline='Explore"
              + " LogicRally',footer_text='logicrally"
              + " learning',contact_email='help@logicrally.local',version=7 where id='main'");
      statement.executeUpdate(
          "insert into studio_site_faqs(site_id,position,question,answer) values('main',0,'What is"
              + " LogicRally?','LOGICRALLY practice')");
      statement.executeUpdate(
          "insert into studio_footer_links(site_id,position,label,url) values('main',0,'LogicRally"
              + " support','/support')");
      statement.executeUpdate(
          "insert into"
              + " spring_session(primary_id,session_id,creation_time,last_access_time,max_inactive_interval,expiry_time,principal_name)"
              + " values('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222',1,1,28800,999999999,'retained-learner')");
    }
    assertEquals(1, flyway(url).migrate().migrationsExecuted);
    assertEquals(0, flyway(url).migrate().migrationsExecuted);
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      try (var row =
          statement.executeQuery(
              "select id,email,password_hash,timezone from accounts where id='retained-learner'")) {
        assertTrue(row.next());
        assertEquals("retained-learner", row.getString("id"));
        assertEquals("learner@quavik.local", row.getString("email"));
        assertEquals(hash, row.getString("password_hash"));
        assertTrue(passwords.matches("LearnLogicRally!2026", row.getString("password_hash")));
        assertFalse(passwords.matches("LearnQuavik!2026", row.getString("password_hash")));
        assertEquals("Asia/Kolkata", row.getString("timezone"));
      }
      try (var row =
          statement.executeQuery(
              "select brand_name,hero_headline,footer_text,contact_email,version from"
                  + " studio_site_settings where id='main'")) {
        assertTrue(row.next());
        assertEquals("Quavik", row.getString(1));
        assertEquals("Explore Quavik", row.getString(2));
        assertEquals("quavik learning", row.getString(3));
        assertEquals("help@quavik.local", row.getString(4));
        assertEquals(8, row.getInt(5));
      }
      try (var row = statement.executeQuery("select question,answer from studio_site_faqs")) {
        assertTrue(row.next());
        assertEquals("What is Quavik?", row.getString(1));
        assertEquals("QUAVIK practice", row.getString(2));
      }
      try (var row =
          statement.executeQuery(
              "select n.text,d.code,p.status,v.payload,s.principal_name from notes n join"
                  + " code_drafts d on d.account_id=n.account_id join progress p on"
                  + " p.account_id=n.account_id join content_versions v on"
                  + " v.content_id=n.content_id join spring_session s on"
                  + " s.principal_name=n.account_id where n.id='retained-note'")) {
        assertTrue(row.next());
        assertEquals("LogicRally private notes must remain exact", row.getString(1));
        assertEquals("// LogicRally retained source", row.getString(2));
        assertEquals("SELF_COMPLETED", row.getString(3));
        assertEquals("{\"name\":\"LogicRally\"}", row.getString(4));
        assertEquals("retained-learner", row.getString(5));
      }
      try (var row =
          statement.executeQuery(
              "select price_minor,currency from products where id='incident-pack'")) {
        assertTrue(row.next());
        assertEquals(20000, row.getInt(1));
        assertEquals("USD", row.getString(2));
      }
      try (var row =
          statement.executeQuery(
              "select price_minor,currency from products where id='company-pass'")) {
        assertTrue(row.next());
        assertEquals(3700, row.getInt(1));
        assertEquals("INR", row.getString(2));
      }
      try (var row =
          statement.executeQuery(
              "select email,password_hash from accounts where id='ordinary-learner'")) {
        assertTrue(row.next());
        assertEquals("owner@example.test", row.getString(1));
        assertEquals("ordinary-hash", row.getString(2));
      }
    }
  }

  @Test
  void addressCollisionFailsRatherThanMergingOrOverwritingEitherAccount() throws Exception {
    String url = database();
    Flyway.configure().dataSource(url, "sa", "").target("15").load().migrate();
    try (var connection = DriverManager.getConnection(url, "sa", "")) {
      account(connection, "old-account", "admin@logicrally.local", "old-password-hash");
      account(connection, "new-account", "admin@quavik.local", "new-password-hash");
    }
    assertThrows(org.flywaydb.core.api.FlywayException.class, () -> flyway(url).migrate());
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement();
        var rows =
            statement.executeQuery("select id,email,password_hash from accounts order by id")) {
      assertTrue(rows.next());
      assertEquals("new-account", rows.getString(1));
      assertEquals("admin@quavik.local", rows.getString(2));
      assertEquals("new-password-hash", rows.getString(3));
      assertTrue(rows.next());
      assertEquals("old-account", rows.getString(1));
      assertEquals("admin@logicrally.local", rows.getString(2));
      assertEquals("old-password-hash", rows.getString(3));
      assertFalse(rows.next());
    }
  }

  @Test
  void customManagedBrandAndConfigurationFallbackRemainUnchanged() throws Exception {
    String url = database();
    Flyway.configure().dataSource(url, "sa", "").target("15").load().migrate();
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      statement.executeUpdate(
          "update studio_site_settings set brand_name='Owner custom studio',hero_headline='Original"
              + " custom headline',version=9 where id='main'");
    }
    flyway(url).migrate();
    try (var connection = DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement();
        var row =
            statement.executeQuery(
                "select brand_name,hero_headline,version from studio_site_settings where"
                    + " id='main'")) {
      assertTrue(row.next());
      assertEquals("Owner custom studio", row.getString(1));
      assertEquals("Original custom headline", row.getString(2));
      assertEquals(9, row.getInt(3));
    }
    assertThrows(
        IllegalStateException.class,
        () -> Bootstrap.validateProductionData(false, 0, "admin@logicrally.local"));
    assertThrows(
        IllegalStateException.class,
        () -> Bootstrap.validateProductionData(false, 0, "admin@quavik.local"));
  }
}
