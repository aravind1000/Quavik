package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:lab-source-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "quavik.labs-path=../labs"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class LabSourceIntegrationTest {
  static final String ID = "the-last-seat";
  static final String FILE = "src/main/java/dev/quavik/lab/BookingService.java";
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired ContentService content;
  private final Path fixtureRoot =
      Path.of("target", "lab-source-workspaces").toAbsolutePath().normalize();
  Path temporary;

  @BeforeEach
  void workspace() throws Exception {
    Files.createDirectories(fixtureRoot);
    temporary = Files.createTempDirectory(fixtureRoot, "case-").toRealPath();
    assertEquals(fixtureRoot, temporary.getParent());
  }

  @AfterEach
  void cleanupWorkspace() throws Exception {
    if (temporary == null) return;
    Path directory = temporary.toAbsolutePath().normalize();
    if (!directory.getParent().equals(fixtureRoot)
        || !directory.getFileName().toString().startsWith("case-"))
      throw new IllegalStateException("Unsafe test cleanup target");
    // Files.walk does not follow links. Delete only the generated workspace's entries.
    try (var entries = Files.walk(directory)) {
      for (Path path : entries.sorted(Comparator.reverseOrder()).toList()) {
        if (!path.toAbsolutePath().normalize().startsWith(directory))
          throw new IllegalStateException("Unsafe test cleanup entry");
        Files.delete(path);
      }
    }
  }

  @Test
  void onlyPermittedStarterSourceIsReturnedAndEveryPaidLabRequiresBackendAccess() throws Exception {
    String learner = account("LEARNER"), administrator = account("ADMIN");
    for (String id :
        List.of(
            ID,
            "the-slow-catalogue",
            "the-half-finished-order",
            "the-stale-profile",
            "the-retry-spiral")) {
      if (!id.equals(ID)) {
        mvc.perform(
                get("/api/labs/" + id + "/starter-source")
                    .with(SecurityMockMvcRequestPostProcessors.user(learner).roles("LEARNER")))
            .andExpect(status().isForbidden());
      }
      var response =
          mvc.perform(
                  get("/api/labs/" + id + "/starter-source")
                      .with(
                          SecurityMockMvcRequestPostProcessors.user(
                                  id.equals(ID) ? learner : administrator)
                              .roles(id.equals(ID) ? "LEARNER" : "ADMIN")))
              .andExpect(status().isOk())
              .andExpect(jsonPath("$.contentId").value(id))
              .andExpect(jsonPath("$.version").value(2))
              .andExpect(jsonPath("$.executionAvailable").value(false))
              .andExpect(jsonPath("$.files.length()").value(1))
              .andExpect(jsonPath("$.files[0].language").value("java"))
              .andExpect(jsonPath("$.solution").doesNotExist())
              .andExpect(jsonPath("$.referenceCode").doesNotExist())
              .andExpect(jsonPath("$.verified").doesNotExist())
              .andExpect(jsonPath("$.testOutcomes").doesNotExist())
              .andReturn();
      var body = db.parse(response.getResponse().getContentAsString());
      var names = (List<?>) body.get("permittedFiles");
      assertEquals(content.raw(id).get("allowedFiles"), names);
      var files = (List<?>) body.get("files");
      var file = (Map<?, ?>) files.getFirst();
      assertEquals(names.getFirst(), file.get("path"));
      assertEquals(
          Files.readString(Path.of("../labs", id, "starter", names.getFirst().toString())),
          file.get("code"));
      assertEquals(
          Set.of("contentId", "version", "files", "permittedFiles", "executionAvailable"),
          body.keySet());
    }
    mvc.perform(
            get("/api/labs/lesson-collections/starter-source")
                .with(SecurityMockMvcRequestPostProcessors.user(learner).roles("LEARNER")))
        .andExpect(status().isNotFound());
  }

  @Test
  void contentAndManifestVersionsAndPermittedFileListsMustMatch() throws Exception {
    var versioned =
        fixture(
            List.of(FILE),
            List.of(FILE),
            "class BookingService {}".getBytes(StandardCharsets.UTF_8));
    writeManifest(List.of(FILE), 2);
    unavailable(() -> versioned.starter(ID, null));
    var mismatched =
        fixture(
            List.of(FILE), List.of("src/main/java/dev/quavik/lab/OtherService.java"), new byte[0]);
    unavailable(() -> mismatched.starter(ID, null));
  }

  @Test
  void traversalAbsoluteBackslashEvaluatorAndUnsupportedSourcePathsAreRejected() throws Exception {
    for (String path :
        List.of(
            "../reference/BookingService.java",
            "/src/main/java/BookingService.java",
            "src/main/java/../../reference/BookingService.java",
            "src\\main\\java\\BookingService.java",
            "src/test/java/dev/quavik/lab/AcceptanceTest.java",
            "src/main/java/dev/quavik/lab/settings.xml")) {
      var controller = fixture(List.of(path), List.of(path), new byte[0]);
      unavailable(() -> controller.starter(ID, null));
    }
  }

  @Test
  void fileCountDuplicatesAndSourceByteBoundsAreEnforced() throws Exception {
    List<String> excessive = new ArrayList<>();
    for (int index = 0; index <= LabSourceController.MAX_FILES; index++)
      excessive.add("src/main/java/dev/quavik/lab/Source" + index + ".java");
    var tooMany = fixture(excessive, excessive, new byte[0]);
    unavailable(() -> tooMany.starter(ID, null));
    var duplicates = fixture(List.of(FILE, FILE), List.of(FILE, FILE), new byte[0]);
    unavailable(() -> duplicates.starter(ID, null));
    byte[] oversized = new byte[LabSourceController.MAX_SOURCE_BYTES + 1];
    Arrays.fill(oversized, (byte) 'a');
    var tooLarge = fixture(List.of(FILE), List.of(FILE), oversized);
    unavailable(() -> tooLarge.starter(ID, null));
    List<String> combined =
        List.of(
            "src/main/java/dev/quavik/lab/One.java",
            "src/main/java/dev/quavik/lab/Two.java",
            "src/main/java/dev/quavik/lab/Three.java");
    byte[] individual = new byte[90_000];
    Arrays.fill(individual, (byte) 'a');
    var aggregate = fixture(combined, combined, individual);
    try (var zip =
        new ZipOutputStream(Files.newOutputStream(temporary.resolve(ID).resolve("starter.zip")))) {
      for (String name : combined) {
        Path path = temporary.resolve(ID).resolve("starter").resolve(name);
        Files.write(path, individual);
        zip.putNextEntry(new ZipEntry(name));
        zip.write(individual);
        zip.closeEntry();
      }
    }
    unavailable(() -> aggregate.starter(ID, null));
  }

  @Test
  void changedLocalSourceCannotMasqueradeAsAnImmutableVersionedStarter() throws Exception {
    var controller =
        fixture(
            List.of(FILE),
            List.of(FILE),
            "class BookingService {}".getBytes(StandardCharsets.UTF_8));
    assertEquals(1, ((List<?>) controller.starter(ID, null).get("files")).size());
    Files.writeString(
        temporary.resolve(ID).resolve("starter").resolve(FILE),
        "class BookingService { /* changed outside matching archive */ }");
    unavailable(() -> controller.starter(ID, null));
  }

  @Test
  void malformedEncodingIsUnavailableRatherThanReturningCorruptCode() throws Exception {
    var controller = fixture(List.of(FILE), List.of(FILE), new byte[] {(byte) 0xc0, (byte) 0x80});
    unavailable(() -> controller.starter(ID, null));
  }

  @Test
  void sourceSymlinksAreNeverFollowed() throws Exception {
    var controller =
        fixture(
            List.of(FILE),
            List.of(FILE),
            "class BookingService {}".getBytes(StandardCharsets.UTF_8));
    Path source = temporary.resolve(ID).resolve("starter").resolve(FILE);
    Path destination = temporary.resolve("outside-source.java");
    Files.writeString(destination, "class ProtectedMaterial {}");
    Files.delete(source);
    try {
      Files.createSymbolicLink(source, destination);
    } catch (IOException | UnsupportedOperationException exception) {
      org.junit.jupiter.api.Assumptions.assumeTrue(
          false, "Host cannot create symlinks; symlink rejection needs a capable filesystem");
    }
    unavailable(() -> controller.starter(ID, null));
  }

  String account(String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Starter source QA','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        role,
        Db.now());
    return id;
  }

  LabSourceController fixture(List<String> declared, List<String> allowed, byte[] source)
      throws Exception {
    Path directory = temporary.resolve(ID), path = directory.resolve("starter").resolve(FILE);
    Files.createDirectories(path.getParent());
    Files.write(path, source);
    writeManifest(declared, 1);
    Path archive = directory.resolve("starter.zip");
    try (var zip = new ZipOutputStream(Files.newOutputStream(archive))) {
      zip.putNextEntry(new ZipEntry(FILE));
      zip.write(source);
      zip.closeEntry();
    }
    var props = mock(AppProperties.class);
    when(props.labsPath()).thenReturn(temporary.toString());
    var content = mock(ContentService.class);
    when(content.allowed(eq(ID), any()))
        .thenReturn(Map.of("id", ID, "kind", "INCIDENT", "version", 1, "allowedFiles", allowed));
    var storage = mock(ArtifactStorage.class);
    when(storage.labBundle(ID, "starter", 1)).thenReturn(archive);
    return new LabSourceController(content, db, storage, props);
  }

  void writeManifest(List<String> allowed, int version) throws Exception {
    Files.writeString(
        temporary.resolve(ID).resolve("manifest.json"),
        db.stringify(Map.of("id", ID, "contentVersion", version, "allowedFiles", allowed)));
  }

  void unavailable(org.junit.jupiter.api.function.Executable action) {
    var error = assertThrows(ResponseStatusException.class, action);
    assertEquals(503, error.getStatusCode().value());
    assertFalse(error.getReason().contains("ProtectedMaterial"));
  }
}
