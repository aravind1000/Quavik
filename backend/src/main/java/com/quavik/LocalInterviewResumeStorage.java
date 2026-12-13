package com.quavik;

import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class LocalInterviewResumeStorage implements InterviewResumeStorage {
  private final Path root;

  public LocalInterviewResumeStorage(
      @Value("${quavik.interview-studio-upload-dir:./data/interview-studio/resumes}")
          String directory)
      throws IOException {
    root = Path.of(directory).toAbsolutePath().normalize();
    Files.createDirectories(root);
    verifyRoot();
  }

  private void verifyRoot() throws IOException {
    for (Path p = root; p != null; p = p.getParent())
      if (Files.isSymbolicLink(p))
        throw new IOException("Resume storage cannot use symbolic links");
  }

  private Path path(String key) throws IOException {
    verifyRoot();
    InterviewStudioValues.uuid(key);
    Path p = root.resolve(key + ".bin").normalize();
    if (!p.startsWith(root) || Files.isSymbolicLink(p) || Files.isSymbolicLink(root))
      throw new IOException("Invalid private storage key");
    return p;
  }

  public void save(String key, byte[] bytes) throws IOException {
    if (bytes.length > 2097152) throw new IOException("Resume exceeds upload limit");
    Files.write(path(key), bytes, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
  }

  public byte[] read(String key) throws IOException {
    Path p = path(key);
    if (Files.size(p) > 2097152) throw new IOException("Resume exceeds upload limit");
    try (var input = Files.newInputStream(p, LinkOption.NOFOLLOW_LINKS)) {
      return input.readNBytes(2097153);
    }
  }

  public void delete(String key) throws IOException {
    Files.deleteIfExists(path(key));
  }

  public List<String> expiredKeys(Instant cutoff) throws IOException {
    verifyRoot();
    var keys = new ArrayList<String>();
    try (var files = Files.newDirectoryStream(root)) {
      int inspected = 0;
      for (Path file : files) {
        if (++inspected > 200) break;
        String name = file.getFileName().toString();
        if (!name.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.bin"))
          continue;
        var attributes =
            Files.readAttributes(file, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        if (attributes.isRegularFile()
            && !attributes.isSymbolicLink()
            && attributes.lastModifiedTime().toInstant().isBefore(cutoff))
          keys.add(name.substring(0, 36));
      }
    }
    return keys;
  }
}
