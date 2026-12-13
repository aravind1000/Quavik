package com.quavik;

import java.util.*;
import org.springframework.stereotype.Component;

@Component
public class UnavailableInterviewExecutionRunner implements InterviewExecutionRunner {
  public Map<String, Object> capabilities() {
    return Map.of(
        "configured",
        false,
        "languages",
        List.of(),
        "reason",
        "Trusted execution is not configured. Local browser practice remains unverified.");
  }

  public Map<String, Object> submit(String owner, String session, Map<String, Object> source) {
    throw Db.error(
        503,
        "Trusted execution is not configured. No evaluator ran and no tests passed. Code discussion"
            + " and explicitly unverified local practice remain available.");
  }
}
