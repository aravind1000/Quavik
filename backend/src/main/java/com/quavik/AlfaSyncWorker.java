package com.quavik;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Configuration(proxyBeanMethods = false)
@EnableScheduling
class AlfaSchedulingConfiguration {}

/** One bounded page per lease. Network I/O happens outside database transactions. */
@Component
public class AlfaSyncWorker {
  private final AlfaCatalogueService catalogue;
  private final boolean enabled;

  public AlfaSyncWorker(
      AlfaCatalogueService catalogue,
      @Value("${quavik.alfa.worker-enabled:true}") boolean enabled) {
    this.catalogue = catalogue;
    this.enabled = enabled;
  }

  @Scheduled(fixedDelayString = "${quavik.alfa.poll-delay-ms:1000}")
  public void tick() {
    if (enabled) catalogue.runNext();
  }
}
