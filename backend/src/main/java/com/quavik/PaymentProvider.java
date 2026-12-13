package com.quavik;

import java.util.Map;

/** A hosted checkout adapter. Redirects are never proof of payment. */
public interface PaymentProvider {
  boolean configured();

  String mode();

  String unavailableReason();

  Map<String, Object> createCheckout(String orderId);

  Map<String, Object> verifyEvent(byte[] rawBody, String signature);

  Map<String, Object> checkout(String linkId);

  Map<String, Object> findCheckout(String reference);

  Map<String, Object> payment(String paymentId);

  Map<String, Object> refund(String refundId);

  Map<String, Object> refunds(String paymentId);

  default Map<String, Object> dispute(String disputeId) {
    throw Db.error(503, "Payment dispute verification is unavailable");
  }
}
