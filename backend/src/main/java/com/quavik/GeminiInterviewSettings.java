package com.quavik;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public record GeminiInterviewSettings(
    @Value("${GEMINI_API_KEY:}") String apiKey,
    @Value("${GEMINI_INTERVIEW_TEXT_MODEL:gemini-4-hydrogen}") String textModel,
    @Value("${GEMINI_INTERVIEW_LIVE_MODEL:gemini-3.8-live}") String liveModel,
    @Value("${GEMINI_INTERVIEW_VOICE:Kore}") String voice,
    @Value("${GEMINI_INTERVIEW_ENABLED:true}") boolean enabled) {
  public GeminiInterviewSettings {
    apiKey = apiKey.trim();
    if (!textModel.matches("[a-zA-Z0-9._-]{1,100}")
        || !liveModel.matches("[a-zA-Z0-9._-]{1,100}")
        || !voice.matches("[a-zA-Z]{1,40}"))
      throw new IllegalArgumentException("Invalid Gemini interview model or voice configuration");
  }

  public boolean configured() {
    return enabled && !apiKey.isBlank();
  }

  @Override
  public String toString() {
    return "GeminiInterviewSettings[apiKey=REDACTED,textModel="
        + textModel
        + ",liveModel="
        + liveModel
        + ",enabled="
        + enabled
        + "]";
  }

  public String reason() {
    return configured()
        ? "Gemini configured; live model access and provider quota are checked when connecting."
        : "Gemini interview is not configured. Add a server-only GEMINI_API_KEY and select"
            + " supported text/live models. No AI call or credit charge has been made.";
  }
}
