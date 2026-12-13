package com.quavik;

import java.time.Clock;
import org.springframework.context.annotation.*;

@Configuration(proxyBeanMethods = false)
public class PracticeLibraryConfiguration {
  @Bean("dsaPracticeLibrary")
  PracticeLibraryService dsaPracticeLibrary(
      Db db,
      ContentService content,
      PrepProgressService evidence,
      PaymentProvider payments,
      SubscriptionProvider subscriptions,
      Clock clock,
      LearningService learning) {
    return new PracticeLibraryService(
        LibrarySubject.DSA, db, content, evidence, payments, subscriptions, clock, learning);
  }

  @Bean("sqlPracticeLibrary")
  PracticeLibraryService sqlPracticeLibrary(
      Db db,
      ContentService content,
      PrepProgressService evidence,
      PaymentProvider payments,
      SubscriptionProvider subscriptions,
      Clock clock,
      LearningService learning) {
    return new PracticeLibraryService(
        LibrarySubject.SQL, db, content, evidence, payments, subscriptions, clock, learning);
  }
}
