package com.quavik;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("quavik.razorpay")
public record RazorpayProperties(
    String mode, String keyId, String keySecret, String webhookSecret, boolean liveEnabled) {
  public String selectedMode() {
    return mode == null || mode.isBlank() ? "TEST" : mode;
  }
}
