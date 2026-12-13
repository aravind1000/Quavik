package com.quavik;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("quavik.subscriptions")
public record SubscriptionSettings(boolean enabled) {}
