package com.quavik;

import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/interviews/sessions/{session}/rounds/{round}")
public class InterviewSimulationController {
  private final InterviewSimulationService simulations;
  private final InterviewService interviews;

  public InterviewSimulationController(
      InterviewSimulationService simulations, InterviewService interviews) {
    this.simulations = simulations;
    this.interviews = interviews;
  }

  @PostMapping("/start")
  Map<String, Object> start(
      Authentication auth,
      @PathVariable String session,
      @PathVariable int round,
      @RequestBody Map<String, Object> body) {
    simulations.start(auth, session, round, body);
    return interviews.detail(auth, session);
  }

  @PostMapping("/review")
  ResponseEntity<Map<String, Object>> review(
      Authentication auth,
      @PathVariable String session,
      @PathVariable int round,
      @RequestBody Map<String, Object> body) {
    var result = simulations.review(auth, session, round, body);
    var detail = interviews.detail(auth, session);
    detail.put("message", result.message());
    return ResponseEntity.status(result.status()).body(detail);
  }

  @PostMapping("/reviews/{review}/self-review")
  Map<String, Object> selfReview(
      Authentication auth,
      @PathVariable String session,
      @PathVariable int round,
      @PathVariable String review,
      @RequestBody Map<String, Object> body) {
    simulations.fallback(auth, session, round, review, body);
    return interviews.detail(auth, session);
  }
}
