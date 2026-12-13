package com.quavik;

import java.util.Map;
import java.util.function.Consumer;

/** One private provider connection per server-authorized interview round. */
public interface GeminiLiveProvider {
  interface Connection extends AutoCloseable {
    void audio(byte[] pcm16k);

    void audioEnd();

    void text(String text);

    void image(byte[] data, String mimeType);

    void toolResponse(String id, String name, Map<String, Object> response);

    void close();
  }

  boolean configured();

  Connection open(
      String instructions,
      Map<String, Object> context,
      String resumptionHandle,
      Consumer<Map<String, Object>> events);
}
