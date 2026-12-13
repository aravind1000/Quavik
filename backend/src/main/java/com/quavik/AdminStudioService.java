package com.quavik;

import static com.quavik.Db.*;

import java.net.URI;
import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AdminStudioService {
  private final Db db;
  private final ContentService content;
  private final AppProperties props;
  private final Clock clock;

  public AdminStudioService(Db db, ContentService content, AppProperties props, Clock clock) {
    this.db = db;
    this.content = content;
    this.props = props;
    this.clock = clock;
  }

  private OffsetDateTime timestamp() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private void audit(String actor, String action, String details) {
    content.audit(actor, action, null, details);
  }

  static String safeUrl(String value) {
    if (value == null || value.isEmpty()) return "";
    if (!value.equals(value.trim())
        || value.chars().anyMatch(c -> c <= 32 || c == 127)
        || value.contains("\\")) throw error(400, "URL contains unsafe characters");
    URI uri;
    try {
      uri = URI.create(value);
    } catch (IllegalArgumentException invalid) {
      throw error(400, "Invalid URL");
    }
    if (value.startsWith("/")
        && !value.startsWith("//")
        && uri.getRawAuthority() == null
        && uri.getScheme() == null) {
      String decoded = uri.getPath();
      if (decoded == null
          || decoded.startsWith("//")
          || decoded.contains("\\")
          || decoded.chars().anyMatch(c -> c < 32 || c == 127))
        throw error(400, "Unsafe internal URL");
      return value;
    }
    if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null)
      throw error(400, "Use an internal path or an HTTPS URL without credentials");
    return value;
  }

  private void version(Map<String, Object> current, Integer expected, String field) {
    if (expected == null || ((Number) current.get(field)).intValue() != expected)
      throw error(409, "This item changed. Reload before saving your edits.");
  }

  public Map<String, Object> overview() {
    return Map.of(
        "publishedContent",
        db.count("select count(*) from content_items where publication='PUBLISHED'"),
        "draftContent",
        db.count(
            "select count(*) from content_items i where publication='DRAFT' or"
                + " (publication='PUBLISHED' and exists(select 1 from content_versions v where"
                + " v.content_id=i.id and v.version>i.current_version))"),
        "campaigns",
        db.count("select count(*) from studio_campaigns"),
        "scheduledChallenges",
        db.count("select count(*) from studio_daily_challenges"),
        "recentAudit",
        db.rows(
            "select id,action,content_id,details,created_at from audit_events order by created_at"
                + " desc limit 20"));
  }

  public List<Map<String, Object>> campaigns() {
    return db.rows("select * from studio_campaigns order by priority desc,updated_at desc,id");
  }

  public Map<String, Object> campaign(String id) {
    return db.one("select * from studio_campaigns where id=?", id);
  }

  @Transactional
  public Map<String, Object> saveCampaign(
      String actor, String id, AdminStudioRequests.Campaign input) {
    safeUrl(input.ctaUrl());
    if (input.ctaUrl().isBlank() != input.ctaLabel().isBlank())
      throw error(400, "CTA needs both a label and a URL");
    if (input.startsAt() != null
        && input.endsAt() != null
        && !input.endsAt().isAfter(input.startsAt()))
      throw error(400, "End time must follow start time");
    if (input.kind().equals("EVENT")
        && input.publication().equals("PUBLISHED")
        && input.eventAt() == null) throw error(400, "A published event needs its event time");
    String publication = input.publication();
    if (id == null) {
      id = id();
      publication = "DRAFT";
      db.update(
          "insert into"
              + " studio_campaigns(id,version,kind,title,summary,body,placement,cta_label,cta_url,starts_at,ends_at,event_at,offer_code,offer_label,priority,publication,created_at,updated_at)"
              + " values(?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          id,
          input.kind(),
          input.title().trim(),
          input.summary(),
          input.body(),
          canonicalPlacement(input.placement()),
          input.ctaLabel(),
          input.ctaUrl(),
          input.startsAt(),
          input.endsAt(),
          input.eventAt(),
          input.offerCode(),
          input.offerLabel(),
          input.priority(),
          publication,
          timestamp(),
          timestamp());
      audit(actor, "STUDIO_CAMPAIGN_CREATE", "Created draft " + id);
    } else {
      var current = db.one("select * from studio_campaigns where id=? for update", id);
      version(current, input.expectedVersion(), "version");
      db.update(
          "update studio_campaigns set"
              + " version=version+1,kind=?,title=?,summary=?,body=?,placement=?,cta_label=?,cta_url=?,starts_at=?,ends_at=?,event_at=?,offer_code=?,offer_label=?,priority=?,publication=?,updated_at=?"
              + " where id=?",
          input.kind(),
          input.title().trim(),
          input.summary(),
          input.body(),
          canonicalPlacement(input.placement()),
          input.ctaLabel(),
          input.ctaUrl(),
          input.startsAt(),
          input.endsAt(),
          input.eventAt(),
          input.offerCode(),
          input.offerLabel(),
          input.priority(),
          publication,
          timestamp(),
          id);
      audit(actor, "STUDIO_CAMPAIGN_UPDATE", "Saved " + id + " as " + publication);
    }
    return campaign(id);
  }

  @Transactional
  public Map<String, Object> archiveCampaign(String actor, String id, int expected) {
    var row = db.one("select * from studio_campaigns where id=? for update", id);
    version(row, expected, "version");
    db.update(
        "update studio_campaigns set publication='ARCHIVED',version=version+1,updated_at=? where"
            + " id=?",
        timestamp(),
        id);
    audit(actor, "STUDIO_CAMPAIGN_ARCHIVE", "Archived " + id);
    return campaign(id);
  }

  private String canonicalPlacement(String placement) {
    return "ANNOUNCEMENT".equals(placement) ? "BANNER" : placement;
  }

  public List<Map<String, Object>> publicCampaigns(String placement) {
    if (placement != null
        && !Set.of("ANNOUNCEMENT", "BANNER", "HOME", "DASHBOARD", "PRICING").contains(placement))
      throw error(400, "Unknown campaign placement");
    placement = canonicalPlacement(placement);
    String sql =
        "select * from studio_campaigns where publication='PUBLISHED' and (starts_at is null or"
            + " starts_at<=?) and (ends_at is null or ends_at>?)";
    List<Object> args = new ArrayList<>(List.of(timestamp(), timestamp()));
    if (placement != null) {
      sql += " and placement=?";
      args.add(placement);
    }
    return db.rows(sql + " order by priority desc,created_at desc,id", args.toArray());
  }

  public List<Map<String, Object>> events() {
    return db
        .rows(
            "select * from studio_campaigns where kind='EVENT' and publication='PUBLISHED' and"
                + " (ends_at is null or ends_at>?) and (event_at is null or event_at>=?) order by"
                + " event_at,id",
            timestamp(),
            timestamp())
        .stream()
        .map(
            row -> {
              row.put(
                  "upcoming",
                  row.get("startsAt") != null
                      && Instant.parse(row.get("startsAt").toString()).isAfter(clock.instant()));
              return row;
            })
        .toList();
  }

  public Map<String, Object> event(String id) {
    return events().stream()
        .filter(e -> e.get("id").equals(id))
        .findFirst()
        .orElseThrow(() -> error(404, "Event not found"));
  }

  public Map<String, Object> site() {
    var row = db.one("select * from studio_site_settings where id='main'");
    row.remove("id");
    if (row.get("brandName").toString().isBlank()) row.put("brandName", props.name());
    if (row.get("tagline").toString().isBlank()) row.put("tagline", props.tagline());
    row.put(
        "faqs",
        db.rows(
            "select question,answer from studio_site_faqs where site_id='main' order by position"));
    row.put(
        "footerLinks",
        db.rows(
            "select label,url from studio_footer_links where site_id='main' order by position"));
    return row;
  }

  @Transactional
  public Map<String, Object> saveSite(String actor, AdminStudioRequests.Site input) {
    safeUrl(input.heroCtaUrl());
    safeUrl(input.secondaryCtaUrl());
    safeUrl(input.contactUrl());
    input.footerLinks().forEach(link -> safeUrl(link.url()));
    if (input.heroCtaLabel().isBlank() != input.heroCtaUrl().isBlank()
        || input.secondaryCtaLabel().isBlank() != input.secondaryCtaUrl().isBlank())
      throw error(400, "Each CTA needs both a label and a URL");
    var row = db.one("select * from studio_site_settings where id='main' for update");
    version(row, input.expectedVersion(), "version");
    db.update(
        "update studio_site_settings set"
            + " version=version+1,brand_name=?,tagline=?,hero_eyebrow=?,hero_headline=?,hero_description=?,hero_cta_label=?,hero_cta_url=?,secondary_cta_label=?,secondary_cta_url=?,contact_email=?,contact_url=?,footer_text=?,updated_at=?"
            + " where id='main'",
        input.brandName().trim(),
        input.tagline().trim(),
        input.heroEyebrow(),
        input.heroHeadline(),
        input.heroDescription(),
        input.heroCtaLabel(),
        input.heroCtaUrl(),
        input.secondaryCtaLabel(),
        input.secondaryCtaUrl(),
        input.contactEmail(),
        input.contactUrl(),
        input.footerText(),
        timestamp());
    db.update("delete from studio_site_faqs where site_id='main'");
    int position = 0;
    for (var faq : input.faqs())
      db.update(
          "insert into studio_site_faqs(site_id,position,question,answer) values('main',?,?,?)",
          position++,
          faq.question(),
          faq.answer());
    db.update("delete from studio_footer_links where site_id='main'");
    position = 0;
    for (var link : input.footerLinks())
      db.update(
          "insert into studio_footer_links(site_id,position,label,url) values('main',?,?,?)",
          position++,
          link.label(),
          link.url());
    audit(
        actor,
        "STUDIO_SITE_UPDATE",
        "Updated public site settings version " + (input.expectedVersion() + 1));
    return site();
  }

  public Map<String, Object> roadmap() {
    var track =
        db.one(
            "select id,title,description,edit_version as version,admin_managed from tracks order by"
                + " id limit 1");
    var sections =
        db.rows(
            "select id,title,description from track_sections where track_id=? order by"
                + " sort_order,id",
            track.get("id"));
    sections.forEach(
        section ->
            section.put(
                "contentIds",
                db
                    .rows(
                        "select content_id from track_entries where section_id=? order by"
                            + " sort_order,content_id",
                        section.get("id"))
                    .stream()
                    .map(row -> row.get("contentId"))
                    .toList()));
    track.put("sections", sections);
    return track;
  }

  @Transactional
  public Map<String, Object> saveRoadmap(String actor, AdminStudioRequests.Roadmap input) {
    var track = db.one("select * from tracks order by id limit 1 for update");
    version(track, input.expectedVersion(), "editVersion");
    String trackId = track.get("id").toString();
    Set<String> sectionIds = new HashSet<>(), contentIds = new HashSet<>();
    for (var section : input.sections()) {
      if (!sectionIds.add(section.id())) throw error(400, "Roadmap section IDs must be unique");
      if (db.count(
              "select count(*) from track_sections where id=? and track_id<>?",
              section.id(),
              trackId)
          > 0) throw error(400, "Section ID belongs to another roadmap");
      for (String id : section.contentIds()) {
        if (!contentIds.add(id) || contentIds.size() > 300)
          throw error(400, "Use at most 300 unique roadmap entries");
        if (db.count(
                "select count(*) from content_items where id=? and publication='PUBLISHED'", id)
            == 0) throw error(400, "Roadmap entries must refer to published content: " + id);
      }
    }
    db.update(
        "delete from track_entries where section_id in(select id from track_sections where"
            + " track_id=?)",
        trackId);
    db.update("delete from track_sections where track_id=?", trackId);
    int sectionOrder = 0;
    for (var section : input.sections()) {
      db.update(
          "insert into track_sections(id,track_id,title,description,sort_order) values(?,?,?,?,?)",
          section.id(),
          trackId,
          section.title().trim(),
          section.description(),
          sectionOrder++);
      int entry = 0;
      for (String id : section.contentIds())
        db.update(
            "insert into track_entries(section_id,content_id,sort_order) values(?,?,?)",
            section.id(),
            id,
            entry++);
    }
    db.update(
        "update tracks set title=?,description=?,edit_version=edit_version+1,admin_managed=true"
            + " where id=?",
        input.title().trim(),
        input.description(),
        trackId);
    audit(
        actor,
        "STUDIO_ROADMAP_UPDATE",
        "Saved roadmap " + trackId + " version " + (input.expectedVersion() + 1));
    return roadmap();
  }

  public Map<String, Object> pack() {
    return db.one(
        "select id,title,price_minor,currency,edit_version as version from products where"
            + " id='incident-pack'");
  }

  @Transactional
  public Map<String, Object> savePack(String actor, AdminStudioRequests.Pack input) {
    var row = db.one("select * from products where id='incident-pack' for update");
    version(row, input.expectedVersion(), "editVersion");
    db.update(
        "update products set title=?,price_minor=?,currency=?,edit_version=edit_version+1 where"
            + " id='incident-pack'",
        input.title().trim(),
        input.priceMinor(),
        input.currency());
    audit(
        actor,
        "STUDIO_PACK_PRICE_UPDATE",
        "Updated product price to "
            + input.priceMinor()
            + " "
            + input.currency()
            + " minor units; existing order snapshots retained");
    return pack();
  }

  public List<Map<String, Object>> daily() {
    return db.rows(
        "select challenge_date as date,content_id,version,updated_at from studio_daily_challenges"
            + " order by challenge_date desc");
  }

  @Transactional
  public Map<String, Object> saveDaily(
      String actor, LocalDate date, AdminStudioRequests.Daily input) {
    // Serialize new-date creation too, without a database-specific advisory lock.
    db.one("select id from studio_site_settings where id='main' for update");
    var raw = content.publishedRaw(input.contentId());
    if (!raw.get("publication").equals("PUBLISHED")
        || !Set.of("DSA", "SQL").contains(raw.get("kind")))
      throw error(400, "A daily challenge needs a published DSA or SQL exercise");
    var rows = db.rows("select * from studio_daily_challenges where challenge_date=?", date);
    if (rows.isEmpty()) {
      if (input.expectedVersion() != null)
        throw error(409, "Challenge was removed; reload before creating it");
      db.update(
          "insert into studio_daily_challenges(challenge_date,content_id,version,updated_at)"
              + " values(?,?,1,?)",
          date,
          input.contentId(),
          timestamp());
    } else {
      version(rows.getFirst(), input.expectedVersion(), "version");
      db.update(
          "update studio_daily_challenges set content_id=?,version=version+1,updated_at=? where"
              + " challenge_date=?",
          input.contentId(),
          timestamp(),
          date);
    }
    audit(actor, "STUDIO_DAILY_SAVE", "Scheduled " + input.contentId() + " for " + date);
    return db.one(
        "select challenge_date as date,content_id,version,updated_at from studio_daily_challenges"
            + " where challenge_date=?",
        date);
  }

  @Transactional
  public void deleteDaily(String actor, LocalDate date, int expected) {
    db.one("select id from studio_site_settings where id='main' for update");
    var row = db.one("select * from studio_daily_challenges where challenge_date=?", date);
    version(row, expected, "version");
    db.update("delete from studio_daily_challenges where challenge_date=?", date);
    audit(actor, "STUDIO_DAILY_REMOVE", "Removed schedule " + date);
  }

  private LocalDate today() {
    return LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private Map<String, Object> dailyItem(Map<String, Object> row, Authentication auth) {
    var raw = content.publishedRaw(row.get("contentId").toString());
    if (!raw.get("publication").equals("PUBLISHED")) return null;
    return Map.of("date", row.get("date"), "item", content.listing(raw, auth));
  }

  public Map<String, Object> dailyChallenge(LocalDate date, Authentication auth) {
    LocalDate selected = date == null ? today() : date;
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("date", selected);
    result.put("item", null);
    if (selected.isAfter(today())) return result;
    var rows =
        db.rows(
            "select challenge_date as date,content_id from studio_daily_challenges where"
                + " challenge_date=?",
            selected);
    if (!rows.isEmpty()) {
      var value = dailyItem(rows.getFirst(), auth);
      if (value != null) result.put("item", value.get("item"));
    }
    return result;
  }

  public Map<String, Object> dailyHistory(int page, int size, Authentication auth) {
    if (page < 0 || page > 10000 || size < 1 || size > 100) throw error(400, "Invalid pagination");
    var rows =
        db.rows(
            "select d.challenge_date as date,d.content_id from studio_daily_challenges d join"
                + " content_items i on i.id=d.content_id where d.challenge_date<=? and"
                + " i.publication='PUBLISHED' order by d.challenge_date desc",
            today());
    int from = Math.min(rows.size(), page * size), to = Math.min(rows.size(), from + size);
    return Map.of(
        "items",
        rows.subList(from, to).stream()
            .map(row -> dailyItem(row, auth))
            .filter(Objects::nonNull)
            .toList(),
        "total",
        rows.size(),
        "page",
        page,
        "size",
        size);
  }
}
