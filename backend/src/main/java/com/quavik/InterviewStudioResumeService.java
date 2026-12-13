package com.quavik;

import static com.quavik.Db.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipInputStream;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

@Service
public class InterviewStudioResumeService implements AutoCloseable {
  private final Db db;
  private final Clock clock;
  private final InterviewResumeStorage storage;
  private final InterviewStudioProfileService profiles;
  private final TransactionTemplate tx;
  private final boolean worker;

  @Value("${quavik.interview.scheduling-enabled:true}")
  private boolean schedulingEnabled = true;

  private final AtomicBoolean busy = new AtomicBoolean();
  private final ThreadPoolExecutor parser =
      new ThreadPoolExecutor(
          1,
          1,
          0,
          TimeUnit.SECONDS,
          new SynchronousQueue<>(),
          r -> {
            Thread t = new Thread(r, "private-resume-parser");
            t.setDaemon(true);
            return t;
          },
          new ThreadPoolExecutor.AbortPolicy());

  public InterviewStudioResumeService(
      Db db,
      Clock clock,
      InterviewResumeStorage storage,
      InterviewStudioProfileService profiles,
      PlatformTransactionManager manager,
      @Value("${quavik.interview-studio-jobs-enabled:true}") boolean worker) {
    this.db = db;
    this.clock = clock;
    this.storage = storage;
    this.profiles = profiles;
    this.tx = new TransactionTemplate(manager);
    this.worker = worker;
  }

  private OffsetDateTime time() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  public Map<String, Object> list(String owner) {
    return Map.of(
        "items",
        db
            .rows(
                "select id from interview_studio_resumes where account_id=? order by created_at"
                    + " desc limit 30",
                owner)
            .stream()
            .map(r -> get(owner, r.get("id").toString()))
            .toList());
  }

  public Map<String, Object> get(String owner, String id) {
    var row =
        db.one(
            "select * from interview_studio_resumes where id=? and account_id=?",
            InterviewStudioValues.uuid(id),
            owner);
    var m = new LinkedHashMap<String, Object>();
    for (String key : List.of("id", "progress", "createdAt", "updatedAt")) m.put(key, row.get(key));
    m.put("status", row.get("state"));
    m.put("fileName", row.get("originalName"));
    m.put("bytes", row.get("sizeBytes"));
    for (String key : List.of("profileId", "errorCode", "extractedText")) m.put(key, row.get(key));
    m.put("originalRetentionDays", 30);
    m.put("approvalRequired", true);
    return m;
  }

  public Map<String, Object> upload(String owner, MultipartFile file) {
    return tx.execute(
        s -> {
          db.one("select id from accounts where id=? for update", owner);
          return uploadLocked(owner, file);
        });
  }

  private Map<String, Object> uploadLocked(String owner, MultipartFile file) {
    if (file == null || file.isEmpty()) throw error(400, "Choose a PDF or DOCX file");
    byte[] bytes;
    try (var in = file.getInputStream()) {
      bytes = in.readNBytes(2097153);
    } catch (IOException e) {
      throw error(400, "The upload could not be read");
    }
    if (bytes.length > 2097152) throw error(413, "Resume limit is 2 MiB");
    String name =
        Objects.toString(file.getOriginalFilename(), "resume")
            .replaceAll("[\\\\/\\p{Cntrl}:]", "_");
    if (name.length() > 160) name = name.substring(name.length() - 160);
    String lower = name.toLowerCase(Locale.ROOT), type;
    if (lower.endsWith(".pdf")
        && new String(bytes, 0, Math.min(5, bytes.length), StandardCharsets.US_ASCII)
            .equals("%PDF-")) type = "application/pdf";
    else if (lower.endsWith(".docx") && bytes.length >= 4 && bytes[0] == 'P' && bytes[1] == 'K')
      type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    else throw error(400, "Only a genuine PDF or DOCX file is supported");
    String sha;
    try {
      sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
    var old =
        db.rows(
            "select id from interview_studio_resumes where account_id=? and sha256=?", owner, sha);
    if (!old.isEmpty()) return get(owner, old.getFirst().get("id").toString());
    if (db.count("select count(*) from interview_studio_resumes where account_id=?", owner) >= 10
        || db.count(
                "select count(*) from interview_studio_resumes where state in ('QUEUED','PARSING')")
            >= 100) throw error(429, "Resume queue limit reached; delete old uploads or try later");
    String id = Db.id();
    try {
      storage.save(id, bytes);
      db.update(
          "insert into"
              + " interview_studio_resumes(id,account_id,storage_key,original_name,media_type,size_bytes,sha256,state,progress,attempts,created_at,updated_at)"
              + " values(?,?,?,?,?,?,?,'QUEUED',0,0,?,?)",
          id,
          owner,
          id,
          name,
          type,
          bytes.length,
          sha,
          time(),
          time());
    } catch (Exception e) {
      try {
        storage.delete(id);
      } catch (IOException ignored) {
      }
      throw error(503, "Private resume storage is unavailable; no profile was created");
    }
    return get(owner, id);
  }

  public Map<String, Object> retry(String owner, String id) {
    return tx.execute(
        s -> {
          var row =
              db.one(
                  "select * from interview_studio_resumes where id=? and account_id=? for update",
                  InterviewStudioValues.uuid(id),
                  owner);
          if (!row.get("state").equals("FAILED"))
            throw error(409, "Only a failed extraction can be retried");
          if (((Number) row.get("attempts")).intValue() >= 3)
            throw error(409, "Retry limit reached; review the file and replace the upload");
          db.update(
              "update interview_studio_resumes set"
                  + " state='QUEUED',progress=0,error_code=null,updated_at=? where id=?",
              time(),
              id);
          return get(owner, id);
        });
  }

  public Map<String, Object> delete(String owner, String id) {
    String key =
        tx.execute(
            s -> {
              var row =
                  db.one(
                      "select * from interview_studio_resumes where id=? and account_id=? for"
                          + " update",
                      InterviewStudioValues.uuid(id),
                      owner);
              db.update(
                  "update interview_studio_profiles set source_resume_id=null where"
                      + " source_resume_id=? and account_id=?",
                  id,
                  owner);
              db.update(
                  "delete from interview_studio_resumes where id=? and account_id=?", id, owner);
              return row.get("storageKey").toString();
            });
    try {
      storage.delete(key);
    } catch (IOException e) {
      throw error(503, "Upload metadata was removed but file cleanup needs operator retry");
    }
    return Map.of(
        "deleted",
        true,
        "notice",
        "Original file and extracted text deleted. Any editable profile or private interview"
            + " snapshot must be deleted separately.");
  }

  @Scheduled(fixedDelayString = "${quavik.interview-studio-job-delay-ms:1500}")
  public void tick() {
    if (schedulingEnabled && worker && clock.instant() != null) {
      cleanupExpired();
      runOne();
    }
  }

  /** Removes only expired originals and extraction text; approved facts remain owner-managed. */
  public int cleanupExpired() {
    var expired =
        db.rows(
            "select id,account_id from interview_studio_resumes where created_at<? and"
                + " state<>'PARSING' order by created_at,id limit 10",
            time().minusDays(30));
    int removed = 0;
    for (var candidate : expired) {
      Boolean deleted =
          tx.execute(
              s -> {
                var rows =
                    db.rows(
                        "select * from interview_studio_resumes where id=? and account_id=? and"
                            + " created_at<? and state<>'PARSING' for update skip locked",
                        candidate.get("id"),
                        candidate.get("accountId"),
                        time().minusDays(30));
                if (rows.isEmpty()) return false;
                var row = rows.getFirst();
                try {
                  storage.delete(row.get("storageKey").toString());
                } catch (IOException e) {
                  // Keep the metadata so a later bounded sweep can retry the same private file.
                  return false;
                }
                db.update(
                    "update interview_studio_profiles set source_resume_id=null where"
                        + " source_resume_id=? and account_id=?",
                    row.get("id"),
                    row.get("accountId"));
                db.update(
                    "delete from interview_studio_resumes where id=? and account_id=?",
                    row.get("id"),
                    row.get("accountId"));
                return true;
              });
      if (Boolean.TRUE.equals(deleted)) removed++;
    }
    try {
      for (String key : storage.expiredKeys(clock.instant().minus(Duration.ofDays(30)))) {
        if (removed >= 10) break;
        if (db.count("select count(*) from interview_studio_resumes where storage_key=?", key) != 0)
          continue;
        try {
          storage.delete(key);
          removed++;
        } catch (IOException ignored) {
          // A later bounded sweep retries an inaccessible orphan; no unrelated path is touched.
        }
      }
    } catch (IOException ignored) {
      // Metadata-backed cleanup remains available even when a directory scan cannot complete.
    }
    return removed;
  }

  public void runOne() {
    if (!busy.compareAndSet(false, true)) return;
    try {
      var row =
          tx.execute(
              s -> {
                db.update(
                    "update interview_studio_resumes set state=case when attempts<3 then 'QUEUED'"
                        + " else 'FAILED'"
                        + " end,error_code='PARSER_INTERRUPTED',lease_until=null,lease_token=null"
                        + " where state='PARSING' and lease_until<?",
                    time());
                var rows =
                    db.rows(
                        "select * from interview_studio_resumes where state='QUEUED' order by"
                            + " created_at,id limit 1 for update skip locked");
                if (rows.isEmpty()) return null;
                var r = rows.getFirst();
                String lease = Db.id();
                db.update(
                    "update interview_studio_resumes set"
                        + " state='PARSING',progress=20,attempts=attempts+1,lease_until=?,lease_token=?,updated_at=?"
                        + " where id=?",
                    time().plusSeconds(45),
                    lease,
                    time(),
                    r.get("id"));
                r.put("leaseToken", lease);
                return r;
              });
      if (row == null) return;
      String text;
      try {
        Future<String> future =
            parser.submit(
                () ->
                    extract(
                        storage.read(row.get("storageKey").toString()),
                        row.get("mediaType").toString()));
        try {
          text = future.get(15, TimeUnit.SECONDS);
        } finally {
          future.cancel(true);
        }
      } catch (Exception e) {
        String code =
            e instanceof TimeoutException
                ? "PARSER_TIMEOUT"
                : e instanceof RejectedExecutionException ? "PARSER_BUSY" : "UNREADABLE_DOCUMENT";
        db.update(
            "update interview_studio_resumes set"
                + " state='FAILED',progress=0,error_code=?,lease_until=null,lease_token=null,updated_at=?"
                + " where id=? and lease_token=?",
            code,
            time(),
            row.get("id"),
            row.get("leaseToken"));
        return;
      }
      String extracted = text;
      tx.executeWithoutResult(
          s -> {
            var current =
                db.rows(
                    "select * from interview_studio_resumes where id=? and lease_token=? and"
                        + " state='PARSING' for update",
                    row.get("id"),
                    row.get("leaseToken"));
            if (current.isEmpty()) return;
            var profile =
                profiles.insert(
                    row.get("accountId").toString(), suggest(extracted), row.get("id").toString());
            db.update(
                "update interview_studio_resumes set"
                    + " state='REVIEW_REQUIRED',progress=100,profile_id=?,extracted_text=?,error_code=null,lease_until=null,lease_token=null,updated_at=?"
                    + " where id=?",
                profile.get("id"),
                extracted,
                time(),
                row.get("id"));
          });
    } finally {
      busy.set(false);
    }
  }

  String extract(byte[] bytes, String media) throws Exception {
    String text;
    if (media.equals("application/pdf")) {
      try (var document = Loader.loadPDF(bytes)) {
        if (document.isEncrypted() || !document.getCurrentAccessPermission().canExtractContent())
          throw new IOException("Protected PDF");
        if (document.getNumberOfPages() > 20) throw new IOException("Too many pages");
        PDFTextStripper stripper =
            new PDFTextStripper() {
              int count;

              @Override
              protected void writeString(
                  String value, List<org.apache.pdfbox.text.TextPosition> positions)
                  throws IOException {
                count += value.length();
                if (count > 40000) throw new IOException("Too much text");
                super.writeString(value, positions);
              }
            };
        stripper.setSortByPosition(true);
        text = stripper.getText(document);
      }
    } else {
      checkZip(bytes);
      ZipSecureFile.setMinInflateRatio(0.01);
      ZipSecureFile.setMaxEntrySize(8 * 1024 * 1024);
      ZipSecureFile.setMaxTextSize(40000);
      try (var doc = new XWPFDocument(new ByteArrayInputStream(bytes));
          var extractor = new XWPFWordExtractor(doc)) {
        text = extractor.getText();
      }
    }
    text = text.replaceAll("[\\p{Cntrl}&&[^\\n\\t]]", "").strip();
    if (text.isBlank() || text.length() > 40000)
      throw new IOException("No usable bounded text; scanned PDFs need local OCR");
    return text;
  }

  void checkZip(byte[] bytes) throws IOException {
    int entries = 0, total = 0;
    boolean word = false;
    try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
      for (var e = zip.getNextEntry(); e != null; e = zip.getNextEntry()) {
        if (++entries > 100
            || e.getName().contains("..")
            || e.getName().contains("\\")
            || e.getName().startsWith("/")
            || e.getName().contains(":")) throw new IOException("Unsafe archive");
        String name = e.getName().toLowerCase(Locale.ROOT);
        if (name.contains("vbaproject") || name.startsWith("word/embeddings/"))
          throw new IOException("Active document content");
        byte[] chunk = zip.readNBytes(8 * 1024 * 1024 + 1);
        total += chunk.length;
        if (chunk.length > 8 * 1024 * 1024 || total > 8 * 1024 * 1024)
          throw new IOException("Archive expansion limit");
        if (name.endsWith(".xml") || name.endsWith(".rels")) {
          String xml = new String(chunk, StandardCharsets.UTF_8);
          if (xml.contains("<!DOCTYPE")
              || xml.contains("<!ENTITY")
              || xml.matches("(?s).*TargetMode\\s*=\\s*['\"]External['\"].*"))
            throw new IOException("External document relationships are unsupported");
        }
        if (name.equals("word/document.xml")) word = true;
      }
    }
    if (!word) throw new IOException("Not a Word document");
  }

  Map<String, Object> suggest(String text) {
    var profile = InterviewStudioProfileService.empty();
    var match =
        java.util.regex.Pattern.compile("(?im)^\\s*(?:technical )?skills\\s*[:：]\\s*(.{1,500})$")
            .matcher(text);
    if (match.find())
      profile.put(
          "skills",
          Arrays.stream(match.group(1).split("[,;|]"))
              .map(String::trim)
              .filter(s -> !s.isBlank() && s.length() <= 80)
              .distinct()
              .limit(40)
              .toList());
    var summary =
        java.util.regex.Pattern.compile(
                "(?im)^\\s*(?:professional )?(?:summary|profile)\\s*[:：]?\\s*\\n([^\\n]{1,1000})")
            .matcher(text);
    if (summary.find()) profile.put("summary", summary.group(1).trim());
    return profile;
  }

  @Override
  public void close() {
    parser.shutdownNow();
  }
}
