package com.quavik;

import static com.quavik.Db.error;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.ZipFile;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

/** Reads only permitted authored starter files; never executes or extracts learner content. */
@RestController
@RequestMapping("/api/labs")
public class LabSourceController {
  static final int MAX_FILES = 8;
  static final int MAX_SOURCE_BYTES = 100_000;
  static final int MAX_TOTAL_BYTES = 256_000;
  private final ContentService content;
  private final Db db;
  private final ArtifactStorage storage;
  private final Path root;

  public LabSourceController(
      ContentService content, Db db, ArtifactStorage storage, AppProperties props) {
    this.content = content;
    this.db = db;
    this.storage = storage;
    this.root = Path.of(props.labsPath()).toAbsolutePath().normalize();
  }

  @GetMapping("/{id}/starter-source")
  Map<String, Object> starter(@PathVariable String id, Authentication auth) {
    if (!id.matches("[a-z0-9][a-z0-9-]{1,99}")) throw error(400, "Invalid incident ID");
    var raw = content.allowed(id, auth);
    if (!"INCIDENT".equals(raw.get("kind"))) throw error(404, "Incident not found");
    int version = ((Number) raw.get("version")).intValue();
    Path directory = root.resolve(id);
    try {
      Path manifestPath = checked(directory.resolve("manifest.json"));
      var manifest =
          db.parse(new String(readBounded(manifestPath, 65_536), StandardCharsets.UTF_8));
      if (!id.equals(manifest.get("id"))
          || !(manifest.get("contentVersion") instanceof Number n)
          || n.doubleValue() != version) throw unavailable();
      List<String> permitted = permitted(manifest.get("allowedFiles"));
      if (!permitted.equals(permitted(raw.get("allowedFiles")))) throw unavailable();
      Path archive = checked(storage.labBundle(id, "starter", version));
      if (Files.size(archive) > 4_194_304) throw unavailable();
      List<Map<String, String>> files = new ArrayList<>();
      int total = 0;
      try (var zip = new ZipFile(archive.toFile(), StandardCharsets.UTF_8)) {
        if (zip.size() > 256) throw unavailable();
        for (String name : permitted) {
          Path path = checked(directory.resolve("starter").resolve(name));
          byte[] source = readBounded(path, MAX_SOURCE_BYTES);
          if (source.length == 0) throw unavailable();
          total += source.length;
          if (total > MAX_TOTAL_BYTES) throw unavailable();
          var matching = zip.stream().filter(entry -> entry.getName().equals(name)).toList();
          if (matching.size() != 1 || matching.getFirst().isDirectory()) throw unavailable();
          try (var stream = zip.getInputStream(matching.getFirst())) {
            byte[] bundled = stream.readNBytes(MAX_SOURCE_BYTES + 1);
            if (bundled.length > MAX_SOURCE_BYTES || !Arrays.equals(source, bundled))
              throw unavailable();
          }
          String code =
              StandardCharsets.UTF_8
                  .newDecoder()
                  .decode(java.nio.ByteBuffer.wrap(source))
                  .toString();
          if (code.indexOf('\0') >= 0) throw unavailable();
          files.add(Map.of("path", name, "language", "java", "code", code));
        }
      }
      return Map.of(
          "contentId",
          id,
          "version",
          version,
          "files",
          files,
          "permittedFiles",
          permitted,
          "executionAvailable",
          false);
    } catch (IOException | IllegalStateException exception) {
      throw unavailable();
    }
  }

  private List<String> permitted(Object value) {
    if (!(value instanceof List<?> values) || values.isEmpty() || values.size() > MAX_FILES)
      throw unavailable();
    List<String> names = new ArrayList<>();
    for (Object item : values) {
      if (!(item instanceof String name)
          || name.length() > 200
          || !name.matches(
              "src/main/java/(?:[A-Za-z_][A-Za-z0-9_]*/)+[A-Za-z_][A-Za-z0-9_]*\\.java"))
        throw unavailable();
      names.add(name);
    }
    if (new HashSet<>(names).size() != names.size()) throw unavailable();
    return names;
  }

  private Path checked(Path candidate) throws IOException {
    Path absolute = candidate.toAbsolutePath().normalize();
    if (!absolute.startsWith(root) || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS))
      throw unavailable();
    Path part = root;
    if (Files.isSymbolicLink(root) || !root.toRealPath().equals(root)) throw unavailable();
    for (Path segment : root.relativize(absolute)) {
      part = part.resolve(segment);
      if (Files.isSymbolicLink(part) || !part.toRealPath().equals(part)) throw unavailable();
    }
    if (!Files.isRegularFile(absolute, LinkOption.NOFOLLOW_LINKS)) throw unavailable();
    return absolute;
  }

  private byte[] readBounded(Path path, int limit) throws IOException {
    if (Files.size(path) > limit) throw unavailable();
    try (var stream = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
      byte[] bytes = stream.readNBytes(limit + 1);
      if (bytes.length > limit) throw unavailable();
      return bytes;
    }
  }

  private org.springframework.web.server.ResponseStatusException unavailable() {
    return error(
        503,
        "The matching versioned starter source is unavailable. Use the local project download when"
            + " available.");
  }
}
