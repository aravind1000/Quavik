package com.quavik;

import static com.quavik.Db.*;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** Standard Payment Links only. Production always uses the fixed Razorpay HTTPS API. */
@Component
public class RazorpayPaymentProvider implements PaymentProvider {
  private final RazorpayProperties config;
  private final AppProperties app;
  private final Db db;
  private final Clock clock;
  private final URI base;
  private final HttpClient client =
      HttpClient.newBuilder()
          .connectTimeout(Duration.ofSeconds(5))
          .followRedirects(HttpClient.Redirect.NEVER)
          .build();

  @Autowired
  public RazorpayPaymentProvider(RazorpayProperties config, AppProperties app, Db db, Clock clock) {
    this.config = config;
    this.app = app;
    this.db = db;
    this.clock = clock;
    this.base = URI.create("https://api.razorpay.com/v1/");
  }

  /** Package-private injection for src/test loopback HTTP fixtures; never configuration-driven. */
  RazorpayPaymentProvider(
      RazorpayProperties config, AppProperties app, Db db, Clock clock, URI base) {
    this.config = config;
    this.app = app;
    this.db = db;
    this.clock = clock;
    if (!config.selectedMode().equals("TEST")
        || !Set.of("127.0.0.1", "localhost").contains(base.getHost())
        || !"http".equals(base.getScheme())
        || base.getUserInfo() != null
        || base.getQuery() != null
        || base.getFragment() != null
        || !base.getPath().equals("/v1/"))
      throw new IllegalArgumentException("Test fixture must be loopback TEST /v1/");
    this.base = base;
  }

  public String mode() {
    return config.selectedMode();
  }

  public boolean configured() {
    return unavailableReason().isEmpty();
  }

  public String unavailableReason() {
    if (!Set.of("TEST", "LIVE").contains(mode())) return "Razorpay mode must be TEST or LIVE.";
    String prefix = mode().equals("LIVE") ? "rzp_live_" : "rzp_test_";
    if (config.keyId() == null
        || !config.keyId().matches(prefix + "[A-Za-z0-9]{4,80}")
        || config.keySecret() == null
        || config.keySecret().isBlank()
        || config.webhookSecret() == null
        || config.webhookSecret().isBlank())
      return "Razorpay checkout is unavailable: configure matching API keys and a webhook secret."
          + " No access is granted.";
    if (mode().equals("LIVE")
        && (!config.liveEnabled() || app.development() || !app.publicUrl().startsWith("https://")))
      return "Live checkout requires explicit enablement, production mode and an HTTPS public URL.";
    return "";
  }

  Map<String, Object> checkoutPayload(String orderId) {
    var order = db.one("select * from payment_orders where id=?", orderId);
    var body = new LinkedHashMap<String, Object>();
    body.put("amount", order.get("priceMinor"));
    body.put("currency", order.get("currency"));
    body.put("accept_partial", false);
    body.put("reference_id", orderId);
    body.put("description", order.get("productTitle"));
    body.put("expire_by", clock.instant().plusSeconds(1800).getEpochSecond());
    body.put("notify", Map.of("sms", false, "email", false));
    body.put("reminder_enable", false);
    body.put(
        "notes",
        Map.of(
            "orderId",
            orderId,
            "productId",
            order.get("productId"),
            "mode",
            order.get("providerMode")));
    body.put(
        "callback_url", app.publicUrl().replaceAll("/$", "") + "/billing/return?order=" + orderId);
    body.put("callback_method", "get");
    return body;
  }

  public Map<String, Object> createCheckout(String orderId) {
    return request("POST", "payment_links", checkoutPayload(orderId));
  }

  public Map<String, Object> checkout(String id) {
    return request("GET", "payment_links/" + providerId(id, "plink_"), null);
  }

  public Map<String, Object> payment(String id) {
    return request("GET", "payments/" + providerId(id, "pay_"), null);
  }

  public Map<String, Object> dispute(String id) {
    return request("GET", "disputes/" + providerId(id, "disp_"), null);
  }

  public Map<String, Object> refund(String id) {
    return request("GET", "refunds/" + providerId(id, "rfnd_"), null);
  }

  public Map<String, Object> refunds(String id) {
    return request("GET", "payments/" + providerId(id, "pay_") + "/refunds?count=100", null);
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> findCheckout(String reference) {
    UUID.fromString(reference);
    var response =
        request(
            "GET",
            "payment_links?reference_id="
                + URLEncoder.encode(reference, StandardCharsets.UTF_8)
                + "&count=100",
            null);
    Object raw = response.get("payment_links");
    if (!(raw instanceof List<?> links) || links.size() > 100)
      throw error(502, "Invalid Razorpay recovery response");
    var matches =
        links.stream()
            .filter(Map.class::isInstance)
            .map(v -> (Map<String, Object>) v)
            .filter(v -> reference.equals(v.get("reference_id")))
            .toList();
    if (matches.size() > 1)
      throw error(502, "Multiple provider links require owner support; no access was granted");
    return matches.isEmpty() ? null : matches.getFirst();
  }

  static String providerId(String id, String prefix) {
    if (id == null || !id.matches(prefix + "[A-Za-z0-9]{1,100}"))
      throw error(400, "Invalid provider identifier");
    return id;
  }

  static boolean safeCheckoutUrl(String raw) {
    try {
      var uri = URI.create(raw);
      return "https".equals(uri.getScheme())
          && "rzp.io".equals(uri.getHost())
          && uri.getPort() == -1
          && uri.getRawUserInfo() == null
          && uri.getRawQuery() == null
          && uri.getRawFragment() == null
          && raw.length() <= 500
          && uri.getRawPath().matches("/[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*");
    } catch (RuntimeException e) {
      return false;
    }
  }

  Map<String, Object> request(String method, String path, Object body) {
    if (!configured()) throw error(503, unavailableReason());
    CompletableFuture<HttpResponse<byte[]>> pending = null;
    try {
      long waitMillis = PaymentCallBudget.remainingMillis();
      var builder =
          HttpRequest.newBuilder(base.resolve(path))
              .timeout(Duration.ofMillis(Math.min(12000, waitMillis)))
              .header(
                  "Authorization",
                  "Basic "
                      + Base64.getEncoder()
                          .encodeToString(
                              (config.keyId() + ":" + config.keySecret())
                                  .getBytes(StandardCharsets.UTF_8)))
              .header("Accept", "application/json");
      if (body != null)
        builder
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(db.stringify(body)));
      else builder.GET();
      pending = client.sendAsync(builder.build(), info -> new LimitedBody());
      var response = pending.get(waitMillis, TimeUnit.MILLISECONDS);
      byte[] bytes = response.body();
      if (response.statusCode() < 200 || response.statusCode() >= 300)
        throw new RazorpayApiFailure(response.statusCode());
      try {
        return db.parse(new String(bytes, StandardCharsets.UTF_8));
      } catch (IllegalStateException e) {
        throw error(502, "Razorpay returned an invalid response");
      }
    } catch (InterruptedException e) {
      if (pending != null) pending.cancel(true);
      Thread.currentThread().interrupt();
      throw error(503, "Razorpay request interrupted; reconcile the saved order.");
    } catch (TimeoutException e) {
      if (pending != null) pending.cancel(true);
      throw error(503, "Razorpay response timed out; reconcile the saved order.");
    } catch (ExecutionException e) {
      Throwable cause = e.getCause();
      while (cause instanceof CompletionException && cause.getCause() != null)
        cause = cause.getCause();
      if (cause instanceof org.springframework.web.server.ResponseStatusException status)
        throw status;
      throw error(
          503,
          "Razorpay response unavailable; reconcile the saved order before retrying checkout.");
    }
  }

  private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
    private final CompletableFuture<byte[]> result = new CompletableFuture<>();
    private final java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
    private Flow.Subscription subscription;

    public CompletionStage<byte[]> getBody() {
      return result;
    }

    public void onSubscribe(Flow.Subscription value) {
      subscription = value;
      value.request(Long.MAX_VALUE);
    }

    public void onNext(List<ByteBuffer> buffers) {
      if (result.isDone()) return;
      for (var buffer : buffers) {
        if (buffer.remaining() > 262144 - bytes.size()) {
          subscription.cancel();
          result.completeExceptionally(error(502, "Razorpay response exceeded the safety limit"));
          return;
        }
        byte[] chunk = new byte[buffer.remaining()];
        buffer.get(chunk);
        bytes.writeBytes(chunk);
      }
    }

    public void onError(Throwable error) {
      result.completeExceptionally(error);
    }

    public void onComplete() {
      result.complete(bytes.toByteArray());
    }
  }

  public Map<String, Object> verifyEvent(byte[] raw, String signature) {
    if (!configured()) throw error(503, unavailableReason());
    if (raw.length > 262144 || signature == null || !signature.matches("[a-fA-F0-9]{64}"))
      throw error(400, "Invalid webhook signature");
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(
          new SecretKeySpec(config.webhookSecret().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      if (!MessageDigest.isEqual(mac.doFinal(raw), HexFormat.of().parseHex(signature)))
        throw error(400, "Invalid webhook signature");
      try {
        return db.parse(new String(raw, StandardCharsets.UTF_8));
      } catch (IllegalStateException e) {
        throw error(400, "Invalid webhook JSON");
      }
    } catch (java.security.GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }
}
