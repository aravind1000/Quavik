package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.io.ByteArrayOutputStream;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import javax.tools.ToolProvider;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Compiles only project-authored reference/starter constants, never submitted learner source. */
class InterviewSimulationContentTest {
  private final Path fixtureRoot =
      Path.of("target", "interview-content-workspaces").toAbsolutePath().normalize();
  private Path temporary;

  @BeforeEach
  void workspace() throws Exception {
    Files.createDirectories(fixtureRoot);
    if (!fixtureRoot.toRealPath().equals(fixtureRoot))
      throw new IllegalStateException("Reference test workspace must not be redirected");
    temporary = Files.createTempDirectory(fixtureRoot, "case-").toRealPath();
    assertEquals(fixtureRoot, temporary.getParent());
  }

  @AfterEach
  void cleanupWorkspace() throws Exception {
    if (temporary == null) return;
    Path directory = temporary.toAbsolutePath().normalize();
    if (!directory.getParent().equals(fixtureRoot)
        || !directory.getFileName().toString().startsWith("case-")
        || Files.isSymbolicLink(directory))
      throw new IllegalStateException("Unsafe authored reference cleanup target");
    // The default walk does not follow links; bound it before deleting only this owned fixture.
    try (var entries = Files.walk(directory)) {
      var paths = entries.limit(512).sorted(Comparator.reverseOrder()).toList();
      if (paths.size() == 512)
        throw new IllegalStateException(
            "Authored reference fixture exceeded its bounded cleanup size");
      for (Path path : paths) {
        if (!path.toAbsolutePath().normalize().startsWith(directory))
          throw new IllegalStateException("Unsafe authored reference cleanup entry");
        Files.delete(path);
      }
    }
  }

  @Test
  void threeDistinctInterviewersHaveWarmupsAndSixSubstantiveTasksWithTransparentPracticeCriteria() {
    var rounds = InterviewSimulationContent.rounds();
    assertEquals(
        List.of("technical-one", "technical-two", "hr"),
        rounds.stream().map(InterviewSimulationContent.Round::id).toList());
    assertEquals(
        List.of("Mira", "Julian", "Avery"),
        rounds.stream().map(InterviewSimulationContent.Round::interviewerName).toList());
    assertEquals(
        List.of(
            List.of("CODE", "WHITEBOARD"), List.of("WHITEBOARD", "CODE"), List.of("TEXT", "TEXT")),
        rounds.stream()
            .map(
                round -> round.tasks().stream().map(InterviewSimulationContent.Task::kind).toList())
            .toList());
    var ids = new HashSet<String>();
    for (var round : rounds) {
      assertTrue(round.introduction().contains(round.interviewerName()));
      assertTrue(round.warmupQuestion().length() > 60);
      assertEquals(4, round.criteria().size());
      assertEquals(
          3,
          round.criteria().stream().filter(InterviewSimulationContent.Criterion::required).count());
      assertEquals(
          4,
          round.criteria().stream()
              .map(InterviewSimulationContent.Criterion::id)
              .distinct()
              .count());
      for (var task : round.tasks()) {
        assertTrue(ids.add(task.id()), "Stable task IDs must be globally unique");
        assertTrue(task.id().matches("[a-z0-9-]+"));
        assertTrue(task.prompt().length() > 500);
        assertEquals(4, task.rubric().size());
        assertEquals(3, task.probingQuestions().size());
        assertTrue(task.responseExpectations().size() >= 3);
        assertTrue(task.referenceExplanation().length() > 400);
        assertTrue(task.rubric().stream().allMatch(item -> item.length() > 40));
        if (task.kind().equals("CODE")) {
          assertTrue(task.starterCode().contains("public class Main"));
          assertTrue(task.referenceCode().contains("public class Main"));
          assertTrue(task.checks().size() >= 8);
          assertTrue(task.examples().size() >= 2);
          for (var example : task.examples())
            assertTrue(
                task.checks().stream()
                    .anyMatch(
                        check ->
                            check.input().equals(example.input())
                                && check.output().equals(example.output())),
                "Each displayed coding example must have an authored fixture");
        } else {
          assertEquals("", task.referenceCode());
          assertEquals("", task.starterCode());
        }
      }
    }
    assertEquals(6, ids.size());
    assertThrows(UnsupportedOperationException.class, () -> rounds.getFirst().tasks().clear());
    assertTrue(rounds.getLast().introduction().contains("does not infer personality"));
    assertTrue(rounds.getLast().tasks().getLast().prompt().contains("30 + 25 + 60 = 115"));
    assertTrue(InterviewSimulationContent.findRound("missing").isEmpty());
    assertTrue(InterviewSimulationContent.findTask("missing").isEmpty());
  }

  @Test
  void bothReferencesCompileAndPassAllEighteenDeterministicMainInputOutputFixtures()
      throws Exception {
    int executed = 0;
    for (var task :
        InterviewSimulationContent.rounds().stream()
            .flatMap(round -> round.tasks().stream())
            .filter(task -> task.kind().equals("CODE"))
            .toList()) {
      Path directory = compile(task.id() + "-reference", task.referenceCode());
      for (var check : task.checks()) {
        assertEquals(
            check.output(), run(directory, check.input()), task.id() + " input: " + check.input());
        executed++;
      }
    }
    assertEquals(18, executed);
  }

  @Test
  void startersBuildButTheirIntendedIncompleteOrFaultyBehaviorFailsGenuineExamples()
      throws Exception {
    var batch = InterviewSimulationContent.findTask("technical-one-budget-window").orElseThrow();
    var retry = InterviewSimulationContent.findTask("technical-two-retry-review").orElseThrow();
    assertNotEquals(
        batch.examples().getFirst().output(),
        run(compile("batch-starter", batch.starterCode()), batch.examples().getFirst().input()));
    Path baseline = compile("retry-starter", retry.starterCode());
    assertEquals("SUCCEEDED 4", run(baseline, "4\nS\n"));
    assertEquals("SUCCEEDED 3", run(baseline, "3\nPSS\n"));
    assertNotEquals("SUCCEEDED 1", run(baseline, "4\nS\n"));
    assertNotEquals("FAILED_PERMANENT 1", run(baseline, "3\nPSS\n"));
  }

  @Test
  void windowReferenceMatchesAnIndependentExhaustiveWindowOracleIncludingZerosAndEarliestTies()
      throws Exception {
    var task = InterviewSimulationContent.findTask("technical-one-budget-window").orElseThrow();
    Path directory = compile("window-oracle", task.referenceCode());
    try (var loader =
        new URLClassLoader(
            new java.net.URL[] {directory.toUri().toURL()}, ClassLoader.getPlatformClassLoader())) {
      var method = loader.loadClass("Main").getMethod("longestBatch", int[].class, long.class);
      Random random = new Random(617204L);
      for (int caseNumber = 0; caseNumber < 200; caseNumber++) {
        int[] costs = random.ints(random.nextInt(13), 0, 10).toArray();
        long budget = random.nextInt(35);
        long[] expected = {-1, 0, 0};
        for (int start = 0; start < costs.length; start++) {
          long sum = 0;
          for (int end = start; end < costs.length; end++) {
            sum += costs[end];
            int length = end - start + 1;
            if (sum <= budget && length > expected[1]) expected = new long[] {start, length, sum};
          }
        }
        assertArrayEquals(
            expected,
            (long[]) method.invoke(null, costs, budget),
            Arrays.toString(costs) + " budget=" + budget);
      }
    }
  }

  private Path compile(String name, String source) throws Exception {
    Path directory = Files.createDirectory(temporary.resolve(name));
    Path file = directory.resolve("Main.java");
    Files.writeString(file, source, StandardCharsets.UTF_8);
    var compiler = ToolProvider.getSystemJavaCompiler();
    assertNotNull(compiler, "Authored reference validation requires a JDK, not a JRE");
    var diagnostics = new ByteArrayOutputStream();
    int exit =
        compiler.run(
            null,
            diagnostics,
            diagnostics,
            "--release",
            "21",
            "-encoding",
            "UTF-8",
            "-d",
            directory.toString(),
            file.toString());
    assertEquals(0, exit, diagnostics.toString(StandardCharsets.UTF_8));
    return directory;
  }

  private String run(Path directory, String input) throws Exception {
    Path executable =
        Path.of(
            System.getProperty("java.home"),
            "bin",
            System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("win")
                ? "java.exe"
                : "java");
    Process process =
        new ProcessBuilder(executable.toString(), "-Xmx64m", "-cp", directory.toString(), "Main")
            .directory(directory.toFile())
            .redirectErrorStream(true)
            .start();
    try {
      try (var stream = process.getOutputStream()) {
        stream.write(input.getBytes(StandardCharsets.UTF_8));
      }
      boolean finished = process.waitFor(5, TimeUnit.SECONDS);
      if (!finished) {
        process.destroyForcibly();
        process.waitFor(2, TimeUnit.SECONDS);
      }
      assertTrue(finished, "Project-authored reference exceeded its five-second test limit");
      byte[] output = process.getInputStream().readNBytes(8193);
      assertTrue(output.length <= 8192, "Authored reference output must remain bounded");
      assertEquals(0, process.exitValue(), new String(output, StandardCharsets.UTF_8));
      return new String(output, StandardCharsets.UTF_8).strip();
    } finally {
      if (process.isAlive()) process.destroyForcibly();
    }
  }
}
