package com.quavik;

import static com.quavik.Db.*;

import java.nio.file.*;
import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.env.Environment;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@org.springframework.core.annotation.Order(0)
public class Bootstrap implements CommandLineRunner {
  private final Db db;
  private final ContentService content;
  private final AppProperties props;
  private final PasswordEncoder passwords;
  private final Environment environment;

  public Bootstrap(
      Db db,
      ContentService content,
      AppProperties props,
      PasswordEncoder passwords,
      Environment environment) {
    this.db = db;
    this.content = content;
    this.props = props;
    this.passwords = passwords;
    this.environment = environment;
  }

  @Override
  public void run(String... args) throws Exception {
    validatePricing(props.price(), props.currency());
    Set<String> profiles = Set.of(environment.getActiveProfiles());
    boolean explicitProduction = profiles.contains("prod") || profiles.contains("production");
    boolean developmentProfile = profiles.contains("dev") || profiles.contains("native-dev");
    if ((explicitProduction && (props.development() || developmentProfile))
        || (props.development() && !developmentProfile))
      throw new IllegalStateException(
          "Development mode requires an explicit dev/native-dev profile and cannot be combined with"
              + " production profiles");
    if (!props.development()) {
      validateProductionData(
          false,
          db.count(
              "select count(*) from accounts where lower(email) like '%@quavik.local' or"
                  + " lower(email) like '%@logicrally.local'"),
          props.bootstrapEmail());
    }
    db.update(
        "insert into products(id,title,price_minor,currency) select 'incident-pack','Incident"
            + " pack',?,? where not exists(select 1 from products where id='incident-pack')",
        props.price() * 100,
        props.currency());
    if (props.development()) {
      account("learner@quavik.local", "LearnQuavik!2026", "Demo learner", "LEARNER");
      account("admin@quavik.local", "AdminQuavik!2026", "Development admin", "ADMIN");
    } else if (props.bootstrapEmail() != null && !props.bootstrapEmail().isBlank()) {
      if (props.bootstrapPassword() == null || props.bootstrapPassword().length() < 16)
        throw new IllegalStateException(
            "Administrator bootstrap requires a password of at least 16 characters");
      account(
          props.bootstrapEmail().toLowerCase(Locale.ROOT),
          props.bootstrapPassword(),
          "Administrator",
          "ADMIN");
    }
    importContent();
  }

  static void validatePricing(int price, String currency) {
    if (price < 1 || price > 100000 || !Set.of("USD", "INR", "EUR", "GBP").contains(currency))
      throw new IllegalStateException(
          "PACK_PRICE must be an integer from 1 to 100000 major units and PACK_CURRENCY must be"
              + " USD, INR, EUR or GBP; only these two-decimal currencies are supported");
  }

  static void validateProductionData(
      boolean development, int reservedAccounts, String bootstrapEmail) {
    if (!development
        && (reservedAccounts > 0
            || (bootstrapEmail != null
                && (bootstrapEmail.toLowerCase(Locale.ROOT).endsWith("@quavik.local")
                    || bootstrapEmail.toLowerCase(Locale.ROOT).endsWith("@logicrally.local")))))
      throw new IllegalStateException(
          "Production requires a separate database without reserved development accounts and a"
              + " non-development bootstrap email. Retained development sessions and known"
              + " credentials must never become production access.");
  }

  @SuppressWarnings("unchecked")
  @Transactional
  public Map<String, Object> importContent() throws Exception {
    Path path = Path.of(props.contentPath()).toAbsolutePath().normalize();
    if (!Files.isRegularFile(path))
      throw new IllegalStateException(
          "Catalogue not found: "
              + path
              + ". Set CONTENT_PATH to the version-controlled catalogue.");
    Map<String, Object> root = db.parse(Files.readString(path));
    List<Map<String, Object>> items = (List<Map<String, Object>>) root.get("items");
    if (items == null || !Objects.equals(((Number) root.get("version")).intValue(), 1))
      throw new IllegalStateException("Unsupported catalogue schema");
    int index = 0;
    for (Map<String, Object> item : items) content.insert(item, "PUBLISHED", index++);
    for (Map<String, Object> item : items)
      if (item.get("prerequisites") instanceof List<?> prerequisites)
        for (Object pre : prerequisites) {
          if (db.count("select count(*) from content_items where id=?", pre.toString()) == 0)
            throw new IllegalStateException("Unknown prerequisite: " + pre);
          db.update(
              "insert into content_prerequisites(content_id,prerequisite_id) select ?,? where not"
                  + " exists(select 1 from content_prerequisites where content_id=? and"
                  + " prerequisite_id=?)",
              item.get("id"),
              pre.toString(),
              item.get("id"),
              pre.toString());
        }
    // An explicit administrator edit owns the persisted roadmap. Reimporting seeds must not reset
    // it.
    if (db.count("select count(*) from tracks where admin_managed=true") == 0) {
      Map<String, Object> roadmap = db.parse(Files.readString(path.resolveSibling("roadmap.json")));
      String track = required(roadmap, "id", 100);
      String title = required(roadmap, "title", 180),
          description = required(roadmap, "summary", 5000);
      db.update(
          "delete from track_entries where section_id in(select id from track_sections where"
              + " track_id='backend-interview')");
      db.update("delete from track_sections where track_id='backend-interview'");
      db.update("delete from tracks where id='backend-interview'");
      if (db.update("update tracks set title=?,description=? where id=?", title, description, track)
          == 0)
        db.update(
            "insert into tracks(id,title,description) values(?,?,?)", track, title, description);
      db.update(
          "delete from track_entries where section_id in(select id from track_sections where"
              + " track_id=?)",
          track);
      db.update("delete from track_sections where track_id=?", track);
      int sectionIndex = 0;
      for (Map<String, Object> section : (List<Map<String, Object>>) roadmap.get("sections")) {
        String sectionId = track + "-" + required(section, "id", 60);
        db.update(
            "insert into track_sections(id,track_id,title,sort_order) values(?,?,?,?)",
            sectionId,
            track,
            required(section, "title", 180),
            sectionIndex++);
        int entryIndex = 0;
        for (Object entry : (List<?>) section.get("items")) {
          String contentId = entry.toString();
          if (db.count("select count(*) from content_items where id=?", contentId) == 0)
            throw new IllegalStateException("Unknown roadmap content: " + contentId);
          db.update(
              "insert into track_entries(section_id,content_id,sort_order) values(?,?,?)",
              sectionId,
              contentId,
              entryIndex++);
        }
      }
    }
    return Map.of(
        "importedItems",
        items.size(),
        "totalVersions",
        db.count("select count(*) from content_versions"),
        "idempotent",
        true);
  }

  private void account(String email, String password, String display, String role) {
    if (db.count("select count(*) from accounts where email=?", email) > 0) return;
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,?,?,?,true,false,?)",
        id(),
        email,
        passwords.encode(password),
        display,
        "Asia/Kolkata",
        role,
        now());
  }
}
