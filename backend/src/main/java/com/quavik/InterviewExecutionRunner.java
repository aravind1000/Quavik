package com.quavik;

import java.util.Map;

/**
 * Trusted execution must be implemented by an isolated service, never by this JVM or a host shell.
 */
public interface InterviewExecutionRunner {
  Map<String, Object> capabilities();

  Map<String, Object> submit(String owner, String session, Map<String, Object> source);
}
