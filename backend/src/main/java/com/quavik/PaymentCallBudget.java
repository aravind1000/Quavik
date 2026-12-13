package com.quavik;

import java.time.Duration;
import java.util.function.Supplier;

/** Monotonic aggregate deadline shared by the link/payment/refund verification pipeline. */
final class PaymentCallBudget {
  private static final ThreadLocal<Long> DEADLINE = new ThreadLocal<>();

  private PaymentCallBudget() {}

  static <T> T within(Supplier<T> operation) {
    return within(Duration.ofSeconds(22), operation);
  }

  static <T> T within(Duration duration, Supplier<T> operation) {
    if (duration.isNegative()
        || duration.isZero()
        || duration.compareTo(Duration.ofSeconds(22)) > 0)
      throw new IllegalArgumentException("Invalid payment deadline");
    Long previous = DEADLINE.get();
    long deadline = System.nanoTime() + duration.toNanos();
    DEADLINE.set(previous == null ? deadline : Math.min(previous, deadline));
    try {
      return operation.get();
    } finally {
      if (previous == null) DEADLINE.remove();
      else DEADLINE.set(previous);
    }
  }

  static long remainingMillis() {
    Long deadline = DEADLINE.get();
    long remaining =
        deadline == null ? 15000 : Math.min(15000, (deadline - System.nanoTime()) / 1_000_000);
    if (remaining < 1)
      throw Db.error(503, "Payment verification deadline reached; reconcile the saved order.");
    return remaining;
  }
}
