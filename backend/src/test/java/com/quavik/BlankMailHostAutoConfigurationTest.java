package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.mail.autoconfigure.MailSenderAutoConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

class BlankMailHostAutoConfigurationTest {
  @Test
  void aPresentButBlankHostCanStillCreateAMailSenderBean() {
    new ApplicationContextRunner()
        .withConfiguration(AutoConfigurations.of(MailSenderAutoConfiguration.class))
        .withPropertyValues("spring.mail.host=")
        .run(
            context -> {
              assertEquals(1, context.getBeansOfType(JavaMailSender.class).size());
              assertEquals("", context.getBean(JavaMailSenderImpl.class).getHost());
            });
  }
}
