package com.quavik;

import java.io.IOException;
import java.time.Instant;
import java.util.List;

/** Private generated-key storage; original filenames never select filesystem paths. */
public interface InterviewResumeStorage {
  void save(String key, byte[] bytes) throws IOException;

  byte[] read(String key) throws IOException;

  void delete(String key) throws IOException;

  /** At most 200 direct generated-key files are inspected; no directories or links are followed. */
  List<String> expiredKeys(Instant cutoff) throws IOException;
}
