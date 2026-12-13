package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.*;
import java.util.Comparator;
import org.junit.jupiter.api.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class VersionedArtifactStorageTest {
  private final Path fixtureRoot =
      Path.of("target", "versioned-artifact-fixtures").toAbsolutePath().normalize();
  private Path directory;
  private LocalArtifactStorage storage;

  @BeforeEach
  void workspace() throws Exception {
    Files.createDirectories(fixtureRoot);
    directory = Files.createTempDirectory(fixtureRoot, "case-").toRealPath();
    assertEquals(fixtureRoot, directory.getParent());
    AppProperties p = new ApplicationSecurityTest().props(true);
    var props =
        new AppProperties(
            p.name(),
            p.tagline(),
            p.price(),
            p.currency(),
            p.contentPath(),
            directory.toString(),
            p.publicUrl(),
            p.mailFrom(),
            p.development(),
            p.bootstrapEmail(),
            p.bootstrapPassword());
    storage = new LocalArtifactStorage(props, new Db(null, JsonMapper.builder().build()));
  }

  @AfterEach
  void cleanup() throws Exception {
    if (directory == null) return;
    if (!directory.getParent().equals(fixtureRoot)
        || !directory.getFileName().toString().startsWith("case-"))
      throw new IllegalStateException("Unsafe test fixture cleanup");
    try (var paths = Files.walk(directory)) {
      for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) {
        if (!path.toAbsolutePath().normalize().startsWith(directory))
          throw new IllegalStateException("Unsafe test fixture path");
        Files.delete(path);
      }
    }
  }

  private void bundle(Path target, String version, String marker) throws Exception {
    Files.createDirectories(target);
    Files.writeString(target.resolve("manifest.json"), "{\"contentVersion\":" + version + "}");
    Files.writeString(target.resolve("starter.zip"), marker + " starter");
    Files.writeString(target.resolve("reference.zip"), marker + " reference");
  }

  @Test
  void historicalAndCurrentBundlesResolveOnlyTheirMatchingImmutableVersion() throws Exception {
    Path lab = directory.resolve("the-last-seat");
    bundle(lab, "2", "active current");
    bundle(lab.resolve("versions/1"), "1", "historical original namespace");
    bundle(lab.resolve("versions/2"), "2", "current renamed namespace");
    assertEquals(
        "historical original namespace starter",
        Files.readString(storage.labBundle("the-last-seat", "starter", 1)));
    assertEquals(
        "historical original namespace reference",
        Files.readString(storage.labBundle("the-last-seat", "reference", 1)));
    assertEquals(
        "current renamed namespace starter",
        Files.readString(storage.labBundle("the-last-seat", "starter", 2)));
    assertEquals(
        503,
        assertThrows(
                ResponseStatusException.class,
                () -> storage.labBundle("the-last-seat", "starter", 3))
            .getStatusCode()
            .value());
    assertEquals(
        400,
        assertThrows(
                ResponseStatusException.class,
                () -> storage.labBundle("the-last-seat", "starter", 0))
            .getStatusCode()
            .value());
  }

  @Test
  void explicitBrokenVersionCannotFallBackToASeeminglyMatchingActiveArchive() throws Exception {
    Path lab = directory.resolve("the-last-seat");
    bundle(lab, "1", "active");
    bundle(lab.resolve("versions/1"), "2", "wrong historical manifest");
    assertEquals(
        503,
        assertThrows(
                ResponseStatusException.class,
                () -> storage.labBundle("the-last-seat", "starter", 1))
            .getStatusCode()
            .value());
    Files.writeString(lab.resolve("versions/1/manifest.json"), "{\"contentVersion\":1.5}");
    assertEquals(
        503,
        assertThrows(
                ResponseStatusException.class,
                () -> storage.labBundle("the-last-seat", "starter", 1))
            .getStatusCode()
            .value());
    Files.writeString(lab.resolve("versions/1/manifest.json"), "{\"contentVersion\":1}");
    Files.delete(lab.resolve("versions/1/starter.zip"));
    assertEquals(
        503,
        assertThrows(
                ResponseStatusException.class,
                () -> storage.labBundle("the-last-seat", "starter", 1))
            .getStatusCode()
            .value());
  }
}
