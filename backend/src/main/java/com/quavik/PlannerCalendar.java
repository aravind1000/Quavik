package com.quavik;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

/** RFC5545 DATE events use exclusive DTEND and UTF-8 octet-aware content-line folding. */
final class PlannerCalendar {
  private PlannerCalendar() {}

  private static String escape(String value) {
    return value
        .replace("\\", "\\\\")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\n", "\\n")
        .replace(";", "\\;")
        .replace(",", "\\,");
  }

  private static void line(StringBuilder out, String value) {
    int bytes = 0;
    for (int offset = 0; offset < value.length(); ) {
      int point = value.codePointAt(offset);
      String text = new String(Character.toChars(point));
      int size = text.getBytes(StandardCharsets.UTF_8).length;
      if (bytes + size > 75) {
        out.append("\r\n ");
        bytes = 1;
      }
      out.append(text);
      bytes += size;
      offset += Character.charCount(point);
    }
    out.append("\r\n");
  }

  static String render(List<Map<String, Object>> tasks, Instant instant) {
    var out = new StringBuilder();
    line(out, "BEGIN:VCALENDAR");
    line(out, "VERSION:2.0");
    line(out, "PRODID:-//Quavik//Private study planner//EN");
    line(out, "CALSCALE:GREGORIAN");
    String stamp =
        DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'")
            .withZone(ZoneOffset.UTC)
            .format(instant);
    for (var task : tasks) {
      LocalDate date = LocalDate.parse(task.get("scheduledDate").toString());
      line(out, "BEGIN:VEVENT");
      line(out, "UID:" + task.get("id") + "@quavik.local");
      line(out, "DTSTAMP:" + stamp);
      line(out, "DTSTART;VALUE=DATE:" + date.format(DateTimeFormatter.BASIC_ISO_DATE));
      line(out, "DTEND;VALUE=DATE:" + date.plusDays(1).format(DateTimeFormatter.BASIC_ISO_DATE));
      line(out, "SUMMARY:" + escape(task.get("title").toString()));
      line(
          out, "DESCRIPTION:Self-reported study activity. This is not verified coding acceptance.");
      line(out, "STATUS:" + (task.get("status").equals("SKIPPED") ? "CANCELLED" : "CONFIRMED"));
      line(out, "TRANSP:TRANSPARENT");
      line(out, "END:VEVENT");
    }
    line(out, "END:VCALENDAR");
    return out.toString();
  }
}
