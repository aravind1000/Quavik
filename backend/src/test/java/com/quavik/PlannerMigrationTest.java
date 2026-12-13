package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class PlannerMigrationTest {
  @Test
  void v18PreservesRetainedTaskChoicesAndBackfillsOnlyKnownAvailability() throws Exception {
    String url =
        "jdbc:h2:mem:planner-migration-"
            + UUID.randomUUID()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("17").load().migrate();
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('owner','old@example.test','unchanged-hash','Retained"
              + " learner','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into content_items(id,current_version,publication,sort_order,created_at)"
              + " values('retained',1,'PUBLISHED',0,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " content_versions(content_id,version,kind,title,topic,difficulty,minutes,access,summary,body,payload,created_at)"
              + " values('retained',1,'DSA','Retained"
              + " exercise','Arrays','Easy',20,'FREE','Original','Original','{}',CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " planner_tasks(id,account_id,content_id,scheduled_date,minutes,status,manual,created_at)"
              + " values('retained-task','owner','retained','2026-11-03',20,'COMPLETED',true,TIMESTAMP"
              + " WITH TIME ZONE '2026-11-01 01:02:03+00')");
      s.executeUpdate(
          "insert into"
              + " planner_preferences(account_id,days,minutes_per_day,target_date,capacity_minutes,required_minutes,shortfall_minutes)"
              + " values('owner','1,3,5',45,'2026-12-01',180,20,0)");
    }
    var upgraded = Flyway.configure().dataSource(url, "sa", "").target("18").load();
    assertEquals(1, upgraded.migrate().migrationsExecuted);
    assertEquals(0, upgraded.migrate().migrationsExecuted);
    try (var c = DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      try (var row = s.executeQuery("select * from planner_tasks where id='retained-task'")) {
        assertTrue(row.next());
        assertEquals("retained", row.getString("content_id"));
        assertEquals("2026-11-03", row.getDate("scheduled_date").toString());
        assertEquals("COMPLETED", row.getString("status"));
        assertTrue(row.getBoolean("manual"));
        assertNull(row.getObject("completed_at"));
        assertNull(row.getObject("content_version"));
        assertEquals(row.getObject("created_at"), row.getObject("updated_at"));
        assertEquals(1, row.getInt("edit_version"));
        assertEquals("NORMAL", row.getString("priority"));
      }
      try (var rows =
          s.executeQuery(
              "select weekday,minutes from planner_weekly_availability where account_id='owner'"
                  + " order by weekday")) {
        for (int day = 1; day <= 7; day++) {
          assertTrue(rows.next());
          assertEquals(day, rows.getInt(1));
          assertEquals(Set.of(1, 3, 5).contains(day) ? 45 : 0, rows.getInt(2));
        }
        assertFalse(rows.next());
      }
      s.executeUpdate(
          "insert into"
              + " planner_tasks(id,account_id,custom_title,scheduled_date,minutes,status,manual,created_at)"
              + " values('custom-a','owner','Backlog"
              + " a',null,15,'PENDING',true,CURRENT_TIMESTAMP),('custom-b','owner','Backlog"
              + " b',null,15,'PENDING',true,CURRENT_TIMESTAMP)");
      assertThrows(
          SQLException.class,
          () ->
              s.executeUpdate(
                  "insert into"
                      + " planner_tasks(id,account_id,content_id,scheduled_date,minutes,status,manual,created_at)"
                      + " values('duplicate','owner','retained','2026-11-04',20,'PENDING',false,CURRENT_TIMESTAMP)"));
      try (var row = s.executeQuery("select password_hash from accounts where id='owner'")) {
        assertTrue(row.next());
        assertEquals("unchanged-hash", row.getString(1));
      }
    }
  }
}
