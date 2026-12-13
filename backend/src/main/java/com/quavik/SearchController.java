package com.quavik;

import java.util.Map;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SearchController {
  private final SearchService search;

  public SearchController(SearchService search) {
    this.search = search;
  }

  @GetMapping("/api/search")
  Map<String, Object> search(
      Authentication authentication, @RequestParam Map<String, String> query) {
    return search.search(authentication, query);
  }
}
