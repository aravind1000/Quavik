package com.quavik;

import java.util.List;
import java.util.Map;

/** Server-only, bounded Gemini structured generation. Media is never fetched from user URLs. */
public interface GeminiInterviewGateway {
  record Image(String mimeType, byte[] data) {}

  boolean configured();

  String model();

  Map<String, Object> structured(
      String instruction,
      Map<String, Object> input,
      Map<String, Object> schema,
      List<Image> images);
}
