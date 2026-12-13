package com.quavik;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Safe status-only diagnostic. Provider bodies, descriptions and headers are never retained. */
public final class RazorpayApiFailure extends ResponseStatusException {
  private final int upstreamStatus;

  RazorpayApiFailure(int status) {
    super(
        HttpStatus.SERVICE_UNAVAILABLE,
        "Razorpay could not confirm the request. Reconcile before authorizing another payment.");
    this.upstreamStatus = status;
  }

  public int upstreamStatus() {
    return upstreamStatus;
  }

  public boolean isDefinitiveCreateRejection() {
    return java.util.Set.of(400, 401, 403, 404, 422).contains(upstreamStatus);
  }
}
