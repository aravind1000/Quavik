package com.quavik;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class InterviewSettings {
  final String apiKey;
  final String model;
  final int userRequests;
  final int globalRequests;
  final int userTokens;
  final int globalTokens;
  // At most two bounded 4096-output SDK attempts, including the optional schema repair.
  static final int OUTPUT_TOKENS = 8192;

  public InterviewSettings(
      @Value("${GEMINI_API_KEY:}") String apiKey,
      @Value("${GEMINI_INTERVIEW_TEXT_MODEL:gemini-4-hydrogen}") String model,
      @Value("${GEMINI_INTERVIEW_USER_DAILY_REQUESTS:20}") int userRequests,
      @Value("${GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS:200}") int globalRequests,
      @Value("${GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET:100000}") int userTokens,
      @Value("${GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET:1000000}") int globalTokens) {
    this.apiKey = apiKey.trim();
    if (!model.matches("[a-zA-Z0-9._-]{1,100}"))
      throw new IllegalArgumentException("Invalid interview model identifier");
    this.model = model;
    this.userRequests = bounded(userRequests, 1, 100, "user request limit");
    this.globalRequests = bounded(globalRequests, 1, 2000, "global request limit");
    this.userTokens = bounded(userTokens, 2000, 1000000, "user token budget");
    this.globalTokens = bounded(globalTokens, 2000, 10000000, "global token budget");
  }

  private int bounded(int value, int min, int max, String label) {
    if (value < min || value > max)
      throw new IllegalArgumentException("Invalid interview " + label);
    return value;
  }
}
