package com.quavik;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

@Configuration
@EnableScheduling
@ConditionalOnProperty(
    name = "quavik.interview.scheduling-enabled",
    havingValue = "true",
    matchIfMissing = true)
public class InterviewStudioScheduling {}
