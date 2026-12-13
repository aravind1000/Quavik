package com.quavik;

import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

@Component
@Order(10)
public class DsaBootstrap implements CommandLineRunner {
  private final DsaService dsa;

  public DsaBootstrap(DsaService dsa) {
    this.dsa = dsa;
  }

  @Override
  public void run(String... args) {
    dsa.seed();
  }
}
