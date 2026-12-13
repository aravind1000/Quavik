package com.quavik;

import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

@Component
@Order(11)
public class SqlBootstrap implements CommandLineRunner {
  private final SqlService sql;

  public SqlBootstrap(SqlService sql) {
    this.sql = sql;
  }

  @Override
  public void run(String... args) {
    sql.seed();
  }
}
