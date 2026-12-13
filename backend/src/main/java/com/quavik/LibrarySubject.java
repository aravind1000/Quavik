package com.quavik;

/** Fixed deployment-owned subjects. Request values never choose database identifiers. */
public enum LibrarySubject {
  DSA(
      "dsa_",
      "top-interview-problems",
      "Top interview problems",
      "focused-foundations",
      "Focused foundations",
      "An original starting route through arrays, strings and hashing.",
      6,
      "northstar-engineering",
      "Northstar Engineering"),
  SQL(
      "sql_",
      "top-sql-interview-problems",
      "Top SQL interview problems",
      "sql-foundations",
      "SQL foundations",
      "An original starting route through joins, aggregation and grouping with synthetic data.",
      4,
      "northstar-engineering-sql",
      "Northstar Engineering SQL");
  private final String tablePrefix,
      topSlug,
      topTitle,
      foundationSlug,
      foundationTitle,
      foundationSummary,
      companySlug,
      companyTitle;
  private final int foundationCount;

  LibrarySubject(
      String tablePrefix,
      String topSlug,
      String topTitle,
      String foundationSlug,
      String foundationTitle,
      String foundationSummary,
      int foundationCount,
      String companySlug,
      String companyTitle) {
    this.tablePrefix = tablePrefix;
    this.topSlug = topSlug;
    this.topTitle = topTitle;
    this.foundationSlug = foundationSlug;
    this.foundationTitle = foundationTitle;
    this.foundationSummary = foundationSummary;
    this.foundationCount = foundationCount;
    this.companySlug = companySlug;
    this.companyTitle = companyTitle;
  }

  String tablePrefix() {
    return tablePrefix;
  }

  String topSlug() {
    return topSlug;
  }

  String topTitle() {
    return topTitle;
  }

  String foundationSlug() {
    return foundationSlug;
  }

  String foundationTitle() {
    return foundationTitle;
  }

  String foundationSummary() {
    return foundationSummary;
  }

  int foundationCount() {
    return foundationCount;
  }

  String companySlug() {
    return companySlug;
  }

  String companyTitle() {
    return companyTitle;
  }
}
