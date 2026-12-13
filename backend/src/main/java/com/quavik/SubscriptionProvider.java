package com.quavik;

import java.util.*;

public interface SubscriptionProvider {
  boolean configured();

  boolean operational();

  String mode();

  String unavailableReason();

  Map<String, Object> createPlan(Map<String, Object> snapshot, String mappingId);

  Map<String, Object> plan(String id);

  Map<String, Object> plans(int skip);

  Map<String, Object> createSubscription(Map<String, Object> snapshot, String providerPlan);

  Map<String, Object> subscription(String id);

  Map<String, Object> subscriptions(String providerPlan, int skip);

  Map<String, Object> invoices(String subscription, int skip);

  Map<String, Object> invoice(String id);

  Map<String, Object> payment(String id);

  Map<String, Object> refunds(String id);

  Map<String, Object> refund(String id);

  Map<String, Object> dispute(String id);

  Map<String, Object> cancel(String id, boolean endOfCycle);

  Map<String, Object> verifyEvent(byte[] body, String signature);
}
