package com.quavik;

import static com.quavik.Db.error;

import java.net.URI;
import java.text.Normalizer;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Metadata search. No evaluator, reference solution, code body, or answer key enters the
 * projection.
 */
@Service
public class SearchService {
  private static final List<String> TYPES =
      List.of(
          "DSA",
          "SQL",
          "INCIDENT",
          "LESSON",
          "DESIGN",
          "APTITUDE",
          "COLLECTION",
          "NOTE",
          "LIST",
          "INTERVIEW",
          "PLANNER");
  private static final Set<String> PARAMETERS = Set.of("q", "type", "page", "size");
  private final Db db;
  private final ContentService content;
  private final DsaService dsa;

  public SearchService(Db db, ContentService content, DsaService dsa) {
    this.db = db;
    this.content = content;
    this.dsa = dsa;
  }

  // One snapshot keeps counts, facets, and the page consistent during a concurrent publication.
  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> search(Authentication auth, Map<String, String> parameters) {
    if (!PARAMETERS.containsAll(parameters.keySet()))
      throw error(400, "Unsupported search parameter");
    String raw = parameters.getOrDefault("q", "");
    String query = displayQuery(raw);
    String normalized = normalize(query);
    String type = parameters.getOrDefault("type", "ALL").trim().toUpperCase(Locale.ROOT);
    if (!type.equals("ALL") && !TYPES.contains(type)) throw error(400, "Unknown search type");
    int page = integer(parameters.get("page"), 0, 0, 10000);
    int size = integer(parameters.get("size"), 20, 1, 50);
    String owner = owner(auth);
    Map<String, Object> response = new LinkedHashMap<>();
    response.put("query", query);
    response.put("normalizedQuery", normalized);
    response.put("type", type);
    response.put("page", page);
    response.put("size", size);
    response.put("authenticated", owner != null);
    response.put("ranking", "DETERMINISTIC_TITLE_AND_TOKEN_MATCH");
    response.put("quickLinks", quickLinks());
    if (query.isEmpty()) {
      response.put("items", List.of());
      response.put("total", 0);
      response.put("hasNext", false);
      response.put("facets", TYPES.stream().map(t -> Map.of("type", t, "total", 0)).toList());
      response.put("suggestions", List.of());
      return response;
    }

    Sql documents = documents(owner);
    StringBuilder where = new StringBuilder(" where ");
    var arguments = new ArrayList<Object>(documents.arguments());
    List<String> tokens =
        Arrays.stream(normalized.split(" ")).filter(t -> !t.isEmpty()).distinct().toList();
    // Each token is a literal parameter. Wildcards and SQL syntax in input are never executable.
    for (int i = 0; i < tokens.size(); i++) {
      if (i > 0) where.append(" and ");
      where.append("search_text like ? escape '!'");
      arguments.add("%" + literal(tokens.get(i)) + "%");
    }
    String cte = "with documents as (" + documents.text() + ") ";
    var facets =
        db.rows(
            cte + "select doc_type,count(*) as total from documents" + where + " group by doc_type",
            arguments.toArray());
    Map<String, Object> counts = new HashMap<>();
    for (var facet : facets) counts.put(facet.get("docType").toString(), facet.get("total"));
    long total =
        type.equals("ALL")
            ? facets.stream().mapToLong(f -> ((Number) f.get("total")).longValue()).sum()
            : ((Number) counts.getOrDefault(type, 0)).longValue();
    response.put(
        "facets",
        TYPES.stream().map(t -> Map.of("type", t, "total", counts.getOrDefault(t, 0))).toList());
    if (!type.equals("ALL")) {
      where.append(" and doc_type=?");
      arguments.add(type);
    }
    // Scores depend only on visible metadata, with stable tie-breakers. No AI or activity score.
    String rank =
        "case when lower(title)=? then 0 when lower(title) like ? escape '!' then 1 when ";
    var rankArguments = new ArrayList<Object>();
    rankArguments.add(normalized);
    rankArguments.add(literal(normalized) + "%");
    for (int i = 0; i < tokens.size(); i++) {
      if (i > 0) rank += " and ";
      rank += "lower(title) like ? escape '!'";
      rankArguments.add("%" + literal(tokens.get(i)) + "%");
    }
    rank += " then 2 else 3 end";
    // SELECT placeholders precede WHERE placeholders in JDBC parameter order.
    var pageArguments = new ArrayList<Object>(documents.arguments());
    pageArguments.addAll(rankArguments);
    pageArguments.addAll(arguments.subList(documents.arguments().size(), arguments.size()));
    pageArguments.add((long) page * size);
    pageArguments.add(size);
    var rows =
        db.rows(
            cte
                + "select"
                + " doc_id,doc_type,title,summary,href,scope,source,subject,version,access,external,external_premium,"
                + rank
                + " as relevance from documents"
                + where
                + " order by relevance,lower(title),doc_type,source,doc_id offset ? rows fetch next"
                + " ? rows only",
            pageArguments.toArray());
    boolean pack = content.pack(auth), company = dsa.companyAccess(auth);
    var items = rows.stream().map(row -> item(row, pack, company)).toList();
    response.put("items", items);
    response.put("total", total);
    response.put("hasNext", ((long) page + 1) * size < total);
    response.put(
        "suggestions",
        items.stream()
            .limit(5)
            .map(
                item ->
                    Map.of(
                        "label",
                        item.get("title"),
                        "query",
                        suggestionQuery(item.get("title").toString()),
                        "type",
                        item.get("type")))
            .toList());
    return response;
  }

  private Map<String, Object> item(Map<String, Object> row, boolean pack, boolean company) {
    var result = new LinkedHashMap<String, Object>();
    result.put("id", row.get("docId"));
    result.put("type", row.get("docType"));
    result.put("title", row.get("title"));
    result.put("summary", excerpt(Objects.toString(row.get("summary"), ""), 240));
    boolean locked =
        "PACK".equals(row.get("access")) && !pack
            || "COMPANY_PASS".equals(row.get("access")) && !company;
    boolean external = Boolean.TRUE.equals(row.get("external"));
    String href = Objects.toString(row.get("href"), "/search");
    result.put("href", locked ? "/pricing" : safeHref(href, external));
    for (String key : List.of("scope", "source", "subject", "version"))
      result.put(key, row.get(key));
    result.put("locked", locked);
    result.put("external", external && !locked);
    result.put("externalPremium", Boolean.TRUE.equals(row.get("externalPremium")));
    return result;
  }

  private Sql documents(String owner) {
    var selects = new ArrayList<String>();
    var args = new ArrayList<Object>();
    // Retired lessons are intentionally absent, even if historical versions remain stored.
    selects.add(
        "select i.id as doc_id,v.kind as doc_type,v.title,v.summary,case when v.kind='INCIDENT'"
            + " then '/labs/' else '/content/' end || i.id as href,'PUBLIC' as scope,'CATALOGUE' as"
            + " source,cast(null as varchar(16)) as subject,v.version,v.access,false as"
            + " external,false as external_premium,lower(v.title || ' ' || v.topic || ' ' || v.kind"
            + " || ' ' || v.summary) as search_text from content_items i join content_versions v on"
            + " v.content_id=i.id and v.version=i.current_version where i.publication='PUBLISHED'"
            + " and v.kind<>'LESSON' and not exists(select 1 from dsa_problems h join"
            + " dsa_problem_versions p on p.problem_id=h.id and p.version=h.live_version where"
            + " h.publication='PUBLISHED' and p.content_id=i.id and v.kind='DSA') and not"
            + " exists(select 1 from sql_problems h join sql_problem_versions p on"
            + " p.problem_id=h.id and p.version=h.live_version where h.publication='PUBLISHED' and"
            + " p.content_id=i.id and v.kind='SQL')");
    for (String subject : List.of("DSA", "SQL")) {
      String prefix = subject.toLowerCase(Locale.ROOT);
      // One canonical result per original exercise, using the live curator's title and version.
      selects.add(
          "select h.id,'"
              + subject
              + "',v.title,case when v.source='ORIGINAL' then cv.summary else 'External LeetCode"
              + " problem metadata: ' || v.topic end,case when v.source='ORIGINAL' then '/content/'"
              + " || v.content_id else v.url end,'PUBLIC','"
              + subject
              + "_LIBRARY','"
              + subject
              + "',v.version,coalesce(cv.access,'FREE'),v.source='LEETCODE',v.source_premium,lower(v.title"
              + " || ' ' || v.topic || ' "
              + subject
              + " ' || v.difficulty) from "
              + prefix
              + "_problems h join "
              + prefix
              + "_problem_versions v on v.problem_id=h.id and v.version=h.live_version left join"
              + " content_items c on c.id=v.content_id left join content_versions cv on"
              + " cv.content_id=c.id and cv.version=c.current_version where"
              + " h.publication='PUBLISHED' and (v.source='LEETCODE' or (c.publication='PUBLISHED'"
              + " and cv.kind='"
              + subject
              + "'))");
      selects.add(
          "select h.slug,'COLLECTION',v.title,v.summary,'/"
              + prefix
              + "/' || case when v.company is null then 'folders/' else 'companies/' end ||"
              + " h.slug,'PUBLIC','"
              + subject
              + "_COLLECTION','"
              + subject
              + "',v.version,v.access,false,false,lower(v.title || ' ' || v.summary || ' ' ||"
              + " coalesce(v.company,'') || ' "
              + subject
              + " collection') from "
              + prefix
              + "_folders h join "
              + prefix
              + "_folder_versions v on v.folder_slug=h.slug and v.version=h.live_version where"
              + " h.publication='PUBLISHED'");
    }
    selects.add(
        "select t.id,'APTITUDE',t.title,t.summary,'/aptitude/' || lower(t.section) ||"
            + " '?mode=resources&resource=' || t.id,'PUBLIC','APTITUDE_TOPIC',cast(null as"
            + " varchar(16)),cast(null as integer),'FREE',false,false,lower(t.title || ' ' ||"
            + " t.summary || ' ' || t.section || ' aptitude') from aptitude_practice_topics t where"
            + " exists(select 1 from aptitude_practice_sets s join aptitude_practice_set_versions"
            + " sv on sv.set_id=s.id and sv.version=s.current_version where s.topic_id=t.id and"
            + " s.publication='PUBLISHED' and not exists(select 1 from"
            + " aptitude_practice_set_questions q join aptitude_questions h on h.id=q.question_id"
            + " left join aptitude_question_versions v on v.question_id=h.id and"
            + " v.version=h.live_version where q.set_id=s.id and q.set_version=s.current_version"
            + " and (h.publication<>'PUBLISHED' or v.version is null or v.section<>sv.section or"
            + " q.question_version<>h.live_version)))");
    if (owner != null) {
      selects.add(
          "select n.id,'NOTE',coalesce(v.title,'Saved note'),'Private note linked to ' ||"
              + " n.content_id,'/notes?note=' || n.id,'PRIVATE','LEARNER',cast(null as"
              + " varchar(16)),cast(null as integer),'FREE',false,false,lower(coalesce(v.title,'')"
              + " || ' ' || n.content_id || ' ' || n.text || ' note') from notes n left join"
              + " content_items c on c.id=n.content_id left join content_versions v on"
              + " v.content_id=c.id and v.version=c.current_version where n.account_id=?");
      args.add(owner);
      selects.add(
          "select l.id,'LIST',l.title,'Private study list','/lists?list=' ||"
              + " l.id,'PRIVATE','LEARNER',cast(null as varchar(16)),cast(null as"
              + " integer),'FREE',false,false,lower(l.title || ' ' || l.description || ' list')"
              + " from workspace_lists l where l.account_id=?");
      args.add(owner);
      selects.add(
          "select i.id,'INTERVIEW',i.title,'Private interview practice: ' ||"
              + " i.status,'/interview?session=' || i.id,'PRIVATE','GEMINI_STUDIO',cast(null as"
              + " varchar(16)),i.version,'FREE',false,false,lower(i.title || ' ' ||"
              + " i.status || ' interview') from ai_interview_sessions i where"
              + " i.account_id=? and i.deleted_at is null");
      args.add(owner);
      selects.add(
          "select p.id,'PLANNER',coalesce(nullif(p.custom_title,''),v.title,a.title,'Unavailable"
              + " learning task'),'Private study task: ' || p.status,'/planner?task=' ||"
              + " p.id,'PRIVATE','LEARNER',cast(null as"
              + " varchar(16)),p.content_version,'FREE',false,false,lower(coalesce(nullif(p.custom_title,''),v.title,a.title,'')"
              + " || ' ' || p.priority || ' ' || p.status || ' planner') from planner_tasks p left"
              + " join content_items c on c.id=p.content_id left join content_versions v on"
              + " v.content_id=c.id and v.version=c.current_version left join"
              + " aptitude_practice_sets s on s.id=p.aptitude_set_id left join"
              + " aptitude_practice_set_versions a on a.set_id=s.id and a.version=s.current_version"
              + " where p.account_id=?");
      args.add(owner);
    }
    return new Sql(String.join(" union all ", selects), args);
  }

  static String displayQuery(String raw) {
    if (raw == null || raw.length() > 400 || raw.codePoints().anyMatch(Character::isISOControl))
      throw error(400, "Search must be at most 100 characters without control characters");
    String result =
        Normalizer.normalize(raw, Normalizer.Form.NFKC).replaceAll("[\\p{Z}\\s]+", " ").trim();
    int length = result.codePointCount(0, result.length());
    if (length > 100 || length == 1)
      throw error(400, "Search must contain 2..100 characters, or be empty");
    return result;
  }

  static String normalize(String query) {
    String text =
        query
            .toLowerCase(Locale.ROOT)
            .replace("binarysearch", "binary search")
            .replace("linkedlist", "linked list");
    text = text.replaceAll("[^\\p{L}\\p{N}%_!]+", " ").trim().replaceAll(" +", " ");
    if (!query.isEmpty() && text.isEmpty())
      throw error(400, "Search must contain letters, numbers or literal wildcard characters");
    // Singular stems match authored singular and plural topic labels without changing stored text.
    return text.replaceAll("\\bjoins\\b", "join")
        .replaceAll("\\barrays\\b", "array")
        .replaceAll("\\bstacks\\b", "stack")
        .replaceAll("\\bqueues\\b", "queue");
  }

  static String safeHref(String href, boolean external) {
    if (external) {
      try {
        URI uri = URI.create(href);
        if ("https".equals(uri.getScheme())
            && "leetcode.com".equals(uri.getHost())
            && uri.getRawUserInfo() == null
            && uri.getPort() == -1
            && uri.getRawQuery() == null
            && uri.getRawFragment() == null
            && uri.getRawPath().matches("/problems/[a-z0-9]+(?:-[a-z0-9]+)*/")) return href;
      } catch (IllegalArgumentException ignored) {
      }
      return "/search";
    }
    if (href.matches("/(?:content|labs)/[a-z0-9][a-z0-9-]{0,99}")
        || href.matches("/(?:dsa|sql)/(?:folders|companies)/[a-z0-9][a-z0-9-]{0,99}")
        || href.matches(
            "/aptitude/(?:quantitative|logical|verbal)\\?mode=resources&resource=[a-z0-9][a-z0-9-]{0,99}")
        || href.matches(
            "/(?:notes\\?note|lists\\?list|interview\\?session|planner\\?task)=[a-zA-Z0-9-]{1,100}"))
      return href;
    return "/search";
  }

  private static String owner(Authentication auth) {
    return auth == null || !auth.isAuthenticated() || "anonymousUser".equals(auth.getName())
        ? null
        : auth.getName();
  }

  private static String literal(String input) {
    return input.replace("!", "!!").replace("%", "!%").replace("_", "!_");
  }

  private static String suggestionQuery(String title) {
    String normalized = Normalizer.normalize(title, Normalizer.Form.NFKC);
    return normalized.codePointCount(0, normalized.length()) > 100
        ? normalized.substring(0, normalized.offsetByCodePoints(0, 100)).trim()
        : normalized.trim();
  }

  private static String excerpt(String input, int limit) {
    return input.length() > limit ? input.substring(0, limit) + "…" : input;
  }

  private static int integer(String raw, int fallback, int min, int max) {
    if (raw == null) return fallback;
    try {
      if (!raw.matches("[0-9]{1,6}")) throw new NumberFormatException();
      int value = Integer.parseInt(raw);
      if (value < min || value > max) throw new NumberFormatException();
      return value;
    } catch (NumberFormatException invalid) {
      throw error(400, "Search pagination is out of range");
    }
  }

  private static List<Map<String, String>> quickLinks() {
    return List.of(
        Map.of("title", "DSA practice", "href", "/dsa", "type", "DSA"),
        Map.of("title", "SQL practice", "href", "/sql", "type", "SQL"),
        Map.of("title", "Aptitude practice", "href", "/aptitude", "type", "APTITUDE"),
        Map.of("title", "Incident Labs", "href", "/labs", "type", "INCIDENT"));
  }

  private record Sql(String text, List<Object> arguments) {}
}
