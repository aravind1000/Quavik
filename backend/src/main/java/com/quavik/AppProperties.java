package com.quavik;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("quavik")
public record AppProperties(
    String name,
    String tagline,
    int price,
    String currency,
    String contentPath,
    String labsPath,
    String publicUrl,
    String mailFrom,
    boolean development,
    String bootstrapEmail,
    String bootstrapPassword) {}
