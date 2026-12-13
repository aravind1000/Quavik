package com.quavik;

import jakarta.validation.ConstraintViolationException;
import java.util.Map;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
public class ApiErrors {
  @ExceptionHandler(MethodArgumentNotValidException.class)
  ResponseEntity<?> validation(MethodArgumentNotValidException e) {
    return ResponseEntity.badRequest()
        .body(
            Map.of(
                "message",
                "Check the highlighted field values.",
                "errors",
                e.getBindingResult().getFieldErrors().stream()
                    .map(
                        error ->
                            Map.of(
                                "field",
                                error.getField(),
                                "message",
                                error.getDefaultMessage() == null
                                    ? "Invalid value"
                                    : error.getDefaultMessage()))
                    .toList()));
  }

  @ExceptionHandler(ConstraintViolationException.class)
  ResponseEntity<?> constraint(ConstraintViolationException e) {
    return ResponseEntity.badRequest()
        .body(Map.of("message", "One or more field values are invalid."));
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<?> status(ResponseStatusException e) {
    return ResponseEntity.status(e.getStatusCode())
        .body(Map.of("message", e.getReason() == null ? "Request failed" : e.getReason()));
  }

  @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class})
  ResponseEntity<?> bad(Exception e) {
    return ResponseEntity.badRequest()
        .body(Map.of("message", "Invalid request. Check field values and try again."));
  }

  @ExceptionHandler(DataIntegrityViolationException.class)
  ResponseEntity<?> conflict(Exception e) {
    return ResponseEntity.status(409)
        .body(Map.of("message", "The request conflicts with existing data."));
  }
}
